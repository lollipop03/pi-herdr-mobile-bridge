import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  PACKAGE_ROOT,
  SCRIPTS_DIR,
  SCRIPT_NAMES,
  checkBridgeHealth,
  installBridge,
  patchHerdrConfig,
  renderSystemdUnit,
  runBridgeCommand,
  uninstallBridge,
  unpatchHerdrConfig,
} from "../lib/bridge.mjs";
import herdrBridgeExtension, {
  HERDR_BRIDGE_SUBCOMMANDS,
  herdrBridgeToolParameters,
} from "../extensions/herdr-bridge.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.join(PACKAGE_ROOT, "bin", "pi-herdr-mobile-bridge.mjs");

function makeTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-herdr-bridge-test-"));
  return {
    root,
    homeDir: root,
    binDir: path.join(root, ".local", "bin"),
    configPath: path.join(root, ".config", "herdr", "config.toml"),
    systemdDir: path.join(root, ".config", "systemd", "user"),
    stateDir: path.join(root, ".local", "state", "herdr-bridge"),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

test("patchHerdrConfig and unpatchHerdrConfig handle sections, new_cwd, and idempotency", () => {
  const shellPath = "/home/alice/.local/bin/herdr-hc-shell";

  // Empty config.
  const emptyPatched = patchHerdrConfig("", shellPath);
  assert.match(emptyPatched, /\[terminal\]/);
  assert.match(emptyPatched, /default_shell = "\/home\/alice\/\.local\/bin\/herdr-hc-shell"/);
  assert.match(emptyPatched, /new_cwd = "home"/);
  assert.equal(patchHerdrConfig(emptyPatched, shellPath), emptyPatched);

  // Existing config with other sections and new_cwd = "follow".
  const existing = [
    "onboarding = false",
    "",
    "[ui]",
    'status_indicators = "symbols"',
    "",
    "[terminal]",
    'new_cwd = "follow"',
    "",
    "[ui.toast]",
    'delivery = "herdr"',
    "",
  ].join("\n");
  const patched = patchHerdrConfig(existing, shellPath);
  assert.match(patched, /\[ui\]\nstatus_indicators = "symbols"/);
  assert.match(patched, /\[ui\.toast\]\ndelivery = "herdr"/);
  assert.match(patched, /new_cwd = "home"/);
  assert.match(patched, /default_shell = "\/home\/alice\/\.local\/bin\/herdr-hc-shell"/);
  assert.doesNotMatch(patched, /new_cwd = "follow"/);
  assert.equal(patchHerdrConfig(patched, shellPath), patched);

  // Custom new_cwd is preserved.
  const customCwd = '[terminal]\nnew_cwd = "keep-me"\n';
  const patchedCustom = patchHerdrConfig(customCwd, shellPath);
  assert.match(patchedCustom, /new_cwd = "keep-me"/);
  assert.match(patchedCustom, /default_shell = "\/home\/alice\/\.local\/bin\/herdr-hc-shell"/);

  // Unpatch removes only herdr-hc-shell default_shell.
  const unpatched = unpatchHerdrConfig(patched, shellPath);
  assert.doesNotMatch(unpatched, /default_shell/);
  assert.match(unpatched, /new_cwd = "home"/);
  assert.match(unpatched, /\[ui\.toast\]\ndelivery = "herdr"/);

  // Unpatch preserves unrelated custom default_shell.
  const unrelated = '[terminal]\ndefault_shell = "/bin/zsh"\nnew_cwd = "home"\n';
  assert.equal(unpatchHerdrConfig(unrelated, shellPath), unrelated);
});

test("renderSystemdUnit substitutes {{BIN_DIR}}", () => {
  const unit = renderSystemdUnit("/opt/custom/bin");
  assert.doesNotMatch(unit, /\{\{BIN_DIR\}\}/);
  assert.match(unit, /ExecStart=\/opt\/custom\/bin\/herdr-bridge run/);
  assert.match(unit, /Environment=PATH=\/opt\/custom\/bin:/);
});

test("isolated installBridge, checkBridgeHealth, and uninstallBridge", () => {
  const env = makeTempEnv();
  try {
    fs.mkdirSync(path.dirname(env.configPath), { recursive: true });
    const origConfig = '[ui]\nstatus_indicators = "symbols"\n';
    fs.writeFileSync(env.configPath, origConfig, "utf8");

    const before = checkBridgeHealth({ ...env, skipExternal: true });
    assert.equal(before.installed, false);
    assert.equal(before.configured, false);

    const installed = installBridge({ ...env, skipExternal: true });
    assert.equal(installed.ok, true);
    assert.equal(installed.installedScripts.length, SCRIPT_NAMES.length);
    assert.equal(installed.configChanged, true);
    assert.equal(installed.systemdStatus, "written");

    for (const name of SCRIPT_NAMES) {
      const dest = path.join(env.binDir, name);
      assert.equal(fs.existsSync(dest), true);
      const mode = fs.statSync(dest).mode & 0o777;
      assert.equal(mode, 0o755, `${name} should be executable`);
    }

    assert.equal(
      fs.readFileSync(path.join(env.stateDir, "config.toml.bak"), "utf8"),
      origConfig,
    );
    const serviceText = fs.readFileSync(
      path.join(env.systemdDir, "herdr-bridge.service"),
      "utf8",
    );
    assert.match(serviceText, new RegExp(env.binDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

    const after = checkBridgeHealth({ ...env, skipExternal: true });
    assert.equal(after.installed, true);
    assert.equal(after.configured, true);
    assert.equal(after.serviceState, "skipped");

    // Logs reading in isolated state dir.
    fs.writeFileSync(
      path.join(env.stateDir, "bridge.log"),
      "line1\nline2\nline3\n",
      "utf8",
    );
    const logsRes = runBridgeCommand("logs", ["--lines", "2"], env);
    assert.equal(logsRes.ok, true);
    assert.equal(logsRes.text, "line2\nline3");

    const uninstalled = uninstallBridge({ ...env, skipExternal: true });
    assert.equal(uninstalled.ok, true);
    assert.equal(uninstalled.removedScripts.length, SCRIPT_NAMES.length);
    assert.equal(uninstalled.configRestored, true);
    assert.equal(uninstalled.serviceRemoved, true);

    for (const name of SCRIPT_NAMES) {
      assert.equal(fs.existsSync(path.join(env.binDir, name)), false);
    }
    const afterUn = checkBridgeHealth({ ...env, skipExternal: true });
    assert.equal(afterUn.installed, false);
    assert.equal(afterUn.configured, false);
  } finally {
    env.cleanup();
  }
});

test("extensions/herdr-bridge.ts registers command, completions, tool, and session_start hook", async () => {
  const commands = new Map();
  const tools = new Map();
  const events = new Map();
  const sentMessages = [];

  const mockPi = {
    registerCommand(name, opts) {
      commands.set(name, opts);
    },
    registerTool(def) {
      tools.set(def.name, def);
    },
    on(event, handler) {
      events.set(event, handler);
      return () => {};
    },
    sendMessage(msg, opts) {
      sentMessages.push({ msg, opts });
    },
  };

  herdrBridgeExtension(mockPi);

  assert.equal(commands.has("herdr-bridge"), true);
  assert.equal(tools.has("herdr_bridge"), true);
  assert.equal(events.has("session_start"), true);
  assert.equal(herdrBridgeToolParameters.type, "object");
  assert.ok(HERDR_BRIDGE_SUBCOMMANDS.includes("install"));

  const cmd = commands.get("herdr-bridge");
  const completions = cmd.getArgumentCompletions("in");
  assert.deepEqual(completions, [{ value: "install", label: "install" }]);
  assert.equal(cmd.getArgumentCompletions("status "), null);

  const notices = [];
  const ctx = {
    ui: {
      notify(msg, level) {
        notices.push({ msg, level });
      },
    },
  };

  await cmd.handler("help", ctx);
  assert.equal(sentMessages.length, 1);
  assert.match(sentMessages[0].msg.content, /pi-herdr-mobile-bridge/);
  assert.equal(sentMessages[0].opts.triggerTurn, false);
  assert.equal(notices[0].level, "info");

  await cmd.handler("status", ctx);
  assert.equal(sentMessages.length, 2);
  assert.match(sentMessages[1].msg.content, /Service \(herdr-bridge\.service\):/);

  const tool = tools.get("herdr_bridge");
  const logsOut = await tool.execute("call-1", { action: "logs", lines: 5 });
  assert.equal(logsOut.details.ok, true);
  assert.equal(logsOut.content[0].type, "text");

  const testOut = await tool.execute("call-2", { action: "self-test" });
  assert.equal(testOut.details.ok, true);
  assert.match(testOut.content[0].text, /ALL PASSED/);

  // session_start should not throw.
  await events.get("session_start")({}, ctx);
});

test("CLI --help and --version", () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8"),
  );
  const helpRes = spawnSync(process.execPath, [CLI_PATH, "--help"], { encoding: "utf8" });
  assert.equal(helpRes.status, 0);
  assert.match(helpRes.stdout, /pi-herdr-mobile-bridge/);

  const verRes = spawnSync(process.execPath, [CLI_PATH, "--version"], { encoding: "utf8" });
  assert.equal(verRes.status, 0);
  assert.equal(verRes.stdout.trim(), pkg.version);
});

test("bundled scripts/herdr-bridge self-test passes", () => {
  const res = spawnSync(path.join(SCRIPTS_DIR, "herdr-bridge"), ["self-test"], {
    encoding: "utf8",
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(res.stdout, /ALL PASSED/);
});

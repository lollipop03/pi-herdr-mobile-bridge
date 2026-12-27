import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const PACKAGE_ROOT = path.resolve(__dirname, "..");
export const SCRIPTS_DIR = path.join(PACKAGE_ROOT, "scripts");
export const TEMPLATES_DIR = path.join(PACKAGE_ROOT, "templates");
export const SCRIPT_NAMES = [
  "herdr-bridge",
  "herdr-pane-proxy",
  "herdr-hc-shell",
  "herdr-hc-attach",
];
export const SERVICE_NAME = "herdr-bridge.service";

export function resolvePaths(options = {}) {
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const binDir = options.binDir ?? path.join(homeDir, ".local", "bin");
  const configPath =
    options.configPath ?? path.join(homeDir, ".config", "herdr", "config.toml");
  const systemdDir =
    options.systemdDir ?? path.join(homeDir, ".config", "systemd", "user");
  const stateBase =
    env.XDG_STATE_HOME && env.XDG_STATE_HOME.trim()
      ? env.XDG_STATE_HOME.trim()
      : path.join(homeDir, ".local", "state");
  const stateDir = options.stateDir ?? path.join(stateBase, "herdr-bridge");
  return {
    homeDir,
    binDir,
    shellPath: path.join(binDir, "herdr-hc-shell"),
    configPath,
    systemdDir,
    servicePath: path.join(systemdDir, SERVICE_NAME),
    stateDir,
    backupConfigPath: path.join(stateDir, "config.toml.bak"),
  };
}

function escapeTomlBasicString(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function parseTomlQuotedString(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"')) {
    const match = trimmed.match(/^"((?:\\.|[^"\\])*)"/);
    if (match) {
      return match[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
  }
  if (trimmed.startsWith("'")) {
    const match = trimmed.match(/^'([^']*)'/);
    if (match) {
      return match[1];
    }
  }
  return null;
}

function splitLinesPreserve(text) {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const hasTrailingNewline = normalized.endsWith("\n");
  const lines = normalized.split("\n");
  if (hasTrailingNewline) {
    lines.pop();
  }
  return lines;
}

export function patchHerdrConfig(tomlText, shellPath, options = {}) {
  const setNewCwdHome = options.setNewCwdHome !== false;
  const lines = splitLinesPreserve(tomlText ?? "");
  const desiredShellLine = `default_shell = "${escapeTomlBasicString(shellPath)}"`;
  const desiredNewCwdLine = 'new_cwd = "home"';

  const headerIdx = lines.findIndex((line) => /^\s*\[terminal\]\s*(?:#.*)?$/.test(line));
  if (headerIdx === -1) {
    const additions = ["[terminal]", desiredShellLine];
    if (setNewCwdHome) additions.push(desiredNewCwdLine);
    const out = [...lines];
    if (out.length > 0 && out[out.length - 1].trim() !== "") {
      out.push("");
    }
    out.push(...additions);
    return `${out.join("\n")}\n`;
  }

  let sectionEnd = lines.length;
  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    if (/^\s*\[/.test(lines[i])) {
      sectionEnd = i;
      break;
    }
  }

  let hasDefaultShell = false;
  let hasNewCwd = false;
  const updated = lines.slice();

  for (let i = headerIdx + 1; i < sectionEnd; i += 1) {
    const line = updated[i];
    if (/^\s*default_shell\s*=/.test(line)) {
      updated[i] = desiredShellLine;
      hasDefaultShell = true;
    } else if (/^\s*new_cwd\s*=/.test(line)) {
      hasNewCwd = true;
      if (setNewCwdHome) {
        const eqIdx = line.indexOf("=");
        const val = parseTomlQuotedString(line.slice(eqIdx + 1));
        if (val === "follow") {
          updated[i] = desiredNewCwdLine;
        }
      }
    }
  }

  const inserts = [];
  if (!hasDefaultShell) inserts.push(desiredShellLine);
  if (setNewCwdHome && !hasNewCwd) inserts.push(desiredNewCwdLine);

  if (inserts.length > 0) {
    let insertAt = sectionEnd;
    while (insertAt > headerIdx + 1 && updated[insertAt - 1].trim() === "") {
      insertAt -= 1;
    }
    updated.splice(insertAt, 0, ...inserts);
  }

  return `${updated.join("\n")}\n`;
}

export function unpatchHerdrConfig(tomlText, shellPath) {
  if (!tomlText) return "";
  const lines = splitLinesPreserve(tomlText);
  const headerIdx = lines.findIndex((line) => /^\s*\[terminal\]\s*(?:#.*)?$/.test(line));
  if (headerIdx === -1) {
    return tomlText.replace(/\r\n/g, "\n");
  }

  let sectionEnd = lines.length;
  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    if (/^\s*\[/.test(lines[i])) {
      sectionEnd = i;
      break;
    }
  }

  const out = [];
  let changed = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (i > headerIdx && i < sectionEnd && /^\s*default_shell\s*=/.test(line)) {
      const eqIdx = line.indexOf("=");
      const val = parseTomlQuotedString(line.slice(eqIdx + 1));
      if (val && (val === shellPath || val.endsWith("/herdr-hc-shell"))) {
        changed = true;
        continue;
      }
    }
    out.push(line);
  }

  if (!changed) {
    return tomlText.replace(/\r\n/g, "\n");
  }
  return out.length > 0 ? `${out.join("\n")}\n` : "";
}

export function renderSystemdUnit(binDir) {
  const templatePath = path.join(TEMPLATES_DIR, SERVICE_NAME);
  const tpl = fs.readFileSync(templatePath, "utf8");
  return tpl.replaceAll("{{BIN_DIR}}", binDir);
}

function atomicWriteFile(destPath, content, mode = 0o644) {
  const dir = path.dirname(destPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.tmp-${path.basename(destPath)}-${process.pid}-${Date.now()}`,
  );
  try {
    fs.writeFileSync(tmpPath, content);
    fs.chmodSync(tmpPath, mode);
    fs.renameSync(tmpPath, destPath);
  } finally {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failures.
      }
    }
  }
}

function buildExecEnv(paths, baseEnv) {
  const env = { ...(baseEnv ?? process.env) };
  const currentPath = env.PATH ?? "/usr/local/bin:/usr/bin:/bin";
  const parts = currentPath.split(path.delimiter).filter(Boolean);
  if (!parts.includes(paths.binDir)) {
    env.PATH = [paths.binDir, ...parts].join(path.delimiter);
  }
  return env;
}

function runProcess(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    env: options.env ?? process.env,
    timeout: options.timeout ?? 30000,
  });
  const stdout = res.stdout ?? "";
  const stderr = res.stderr ?? "";
  const errorMsg = res.error ? String(res.error.message || res.error) : "";
  const exitCode = typeof res.status === "number" ? res.status : 1;
  const combinedStderr = [stderr.trim(), errorMsg.trim()].filter(Boolean).join("\n");
  return {
    ok: !res.error && exitCode === 0,
    exitCode,
    stdout,
    stderr: combinedStderr,
  };
}

export function installBridge(options = {}) {
  const paths = resolvePaths(options);
  const env = buildExecEnv(paths, options.env);
  const warnings = [];

  fs.mkdirSync(paths.binDir, { recursive: true });
  const installedScripts = [];
  for (const name of SCRIPT_NAMES) {
    const src = path.join(SCRIPTS_DIR, name);
    const dest = path.join(paths.binDir, name);
    atomicWriteFile(dest, fs.readFileSync(src), 0o755);
    installedScripts.push(dest);
  }

  fs.mkdirSync(paths.stateDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(paths.stateDir, 0o700);
  } catch {
    // Ignore permission adjustments on restricted filesystems.
  }

  const existingConfig = fs.existsSync(paths.configPath)
    ? fs.readFileSync(paths.configPath, "utf8")
    : "";
  if (fs.existsSync(paths.configPath) && !fs.existsSync(paths.backupConfigPath)) {
    atomicWriteFile(paths.backupConfigPath, existingConfig, 0o600);
  }

  const patchedConfig = patchHerdrConfig(existingConfig, paths.shellPath, {
    setNewCwdHome: options.setNewCwdHome,
  });
  const configChanged = patchedConfig !== existingConfig.replace(/\r\n/g, "\n");
  if (configChanged || !fs.existsSync(paths.configPath)) {
    atomicWriteFile(paths.configPath, patchedConfig, 0o644);
  }

  if (!options.skipExternal) {
    const reload = runProcess("herdr", ["server", "reload-config"], { env, timeout: 10000 });
    if (!reload.ok) {
      warnings.push(
        `herdr server reload-config skipped/failed: ${reload.stderr || reload.stdout.trim() || `exit ${reload.exitCode}`}`,
      );
    }
  }

  let systemdStatus = "skipped";
  if (!options.skipSystemd) {
    const unit = renderSystemdUnit(paths.binDir);
    atomicWriteFile(paths.servicePath, unit, 0o644);
    if (!options.skipExternal) {
      const daemonReload = runProcess("systemctl", ["--user", "daemon-reload"], { env });
      if (!daemonReload.ok) {
        systemdStatus = "unavailable";
        warnings.push(
          `systemctl --user daemon-reload failed: ${daemonReload.stderr || daemonReload.stdout.trim() || `exit ${daemonReload.exitCode}`}`,
        );
      } else {
        const enableRes = runProcess("systemctl", ["--user", "enable", SERVICE_NAME], { env });
        const restartRes = runProcess("systemctl", ["--user", "restart", SERVICE_NAME], { env });
        if (!enableRes.ok || !restartRes.ok) {
          systemdStatus = "error";
          if (!enableRes.ok) {
            warnings.push(
              `systemctl --user enable failed: ${enableRes.stderr || enableRes.stdout.trim()}`,
            );
          }
          if (!restartRes.ok) {
            warnings.push(
              `systemctl --user restart failed: ${restartRes.stderr || restartRes.stdout.trim()}`,
            );
          }
        } else {
          systemdStatus = "active";
        }
      }
    } else {
      systemdStatus = "written";
    }
  }

  return {
    ok: true,
    installedScripts,
    configPath: paths.configPath,
    configChanged,
    servicePath: options.skipSystemd ? null : paths.servicePath,
    systemdStatus,
    warnings,
  };
}

export function uninstallBridge(options = {}) {
  const paths = resolvePaths(options);
  const env = buildExecEnv(paths, options.env);
  const warnings = [];
  let serviceRemoved = false;

  if (!options.skipSystemd) {
    if (!options.skipExternal) {
      const disableRes = runProcess(
        "systemctl",
        ["--user", "disable", "--now", SERVICE_NAME],
        { env },
      );
      if (!disableRes.ok) {
        warnings.push(
          `systemctl --user disable --now skipped/failed: ${disableRes.stderr || disableRes.stdout.trim()}`,
        );
      }
    }
    if (fs.existsSync(paths.servicePath)) {
      fs.unlinkSync(paths.servicePath);
      serviceRemoved = true;
    }
    if (!options.skipExternal) {
      const reloadUnit = runProcess("systemctl", ["--user", "daemon-reload"], { env });
      if (!reloadUnit.ok) {
        warnings.push(
          `systemctl --user daemon-reload skipped/failed: ${reloadUnit.stderr || reloadUnit.stdout.trim()}`,
        );
      }
    }
  }

  let configRestored = false;
  if (fs.existsSync(paths.configPath)) {
    const existingConfig = fs.readFileSync(paths.configPath, "utf8");
    const restoredConfig = unpatchHerdrConfig(existingConfig, paths.shellPath);
    if (restoredConfig !== existingConfig.replace(/\r\n/g, "\n")) {
      atomicWriteFile(paths.configPath, restoredConfig, 0o644);
      configRestored = true;
      if (!options.skipExternal) {
        const reload = runProcess("herdr", ["server", "reload-config"], { env, timeout: 10000 });
        if (!reload.ok) {
          warnings.push(
            `herdr server reload-config skipped/failed: ${reload.stderr || reload.stdout.trim()}`,
          );
        }
      }
    }
  }

  const removedScripts = [];
  for (const name of SCRIPT_NAMES) {
    const dest = path.join(paths.binDir, name);
    if (fs.existsSync(dest)) {
      fs.unlinkSync(dest);
      removedScripts.push(dest);
    }
  }

  return {
    ok: true,
    removedScripts,
    configRestored,
    serviceRemoved,
    warnings,
  };
}

function resolveBridgeBin(paths) {
  const installed = path.join(paths.binDir, "herdr-bridge");
  try {
    fs.accessSync(installed, fs.constants.X_OK);
    return installed;
  } catch {
    return path.join(SCRIPTS_DIR, "herdr-bridge");
  }
}

function readTailLines(filePath, lineCount) {
  const count = Math.min(500, Math.max(1, Number.isFinite(lineCount) ? Math.trunc(lineCount) : 40));
  if (!fs.existsSync(filePath)) {
    return {
      ok: true,
      exitCode: 0,
      stdout: `No log file at ${filePath}\n`,
      stderr: "",
      text: `No log file at ${filePath}`,
    };
  }
  const content = fs.readFileSync(filePath, "utf8");
  const lines = splitLinesPreserve(content);
  const tail = lines.slice(-count).join("\n");
  const text = tail || `(empty log: ${filePath})`;
  return {
    ok: true,
    exitCode: 0,
    stdout: `${text}\n`,
    stderr: "",
    text,
  };
}

export function runBridgeCommand(action, args = [], options = {}) {
  const paths = resolvePaths(options);
  const env = buildExecEnv(paths, options.env);
  const normalized = String(action || "status").trim();

  if (normalized === "logs") {
    let useProxy = false;
    let lines = 40;
    for (let i = 0; i < args.length; i += 1) {
      const tok = String(args[i]);
      if (tok === "--proxy") {
        useProxy = true;
      } else if (tok === "--lines" && i + 1 < args.length) {
        lines = Number.parseInt(String(args[i + 1]), 10);
        i += 1;
      } else if (tok.startsWith("--lines=")) {
        lines = Number.parseInt(tok.slice("--lines=".length), 10);
      } else if (/^\d+$/.test(tok)) {
        lines = Number.parseInt(tok, 10);
      }
    }
    const logPath = path.join(paths.stateDir, useProxy ? "proxy.log" : "bridge.log");
    return readTailLines(logPath, lines);
  }

  if (normalized === "restart") {
    const res = runProcess("systemctl", ["--user", "restart", SERVICE_NAME], { env });
    const text = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join("\n")
      || (res.ok ? `Restarted ${SERVICE_NAME}.` : `Failed to restart ${SERVICE_NAME}.`);
    return { ...res, text };
  }

  const bin = resolveBridgeBin(paths);
  let cmdArgs;
  switch (normalized) {
    case "status":
      cmdArgs = ["status"];
      break;
    case "adopt":
      cmdArgs = ["adopt"];
      break;
    case "sync":
      cmdArgs = ["sync-once", ...args];
      break;
    case "prune":
      cmdArgs = ["prune", ...args];
      break;
    case "bind":
      cmdArgs = ["bind", ...args];
      break;
    case "unbind":
      cmdArgs = ["unbind", ...args];
      break;
    case "self-test":
      cmdArgs = ["self-test"];
      break;
    default: {
      const text = `Unknown action "${normalized}". Run "help" for available commands.`;
      return { ok: false, exitCode: 1, stdout: "", stderr: text, text };
    }
  }

  const res = runProcess(bin, cmdArgs, { env });
  const text = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join("\n")
    || (res.ok ? `${normalized} succeeded.` : `${normalized} failed (exit ${res.exitCode}).`);
  return { ...res, text };
}

export function checkBridgeHealth(options = {}) {
  const paths = resolvePaths(options);
  const env = buildExecEnv(paths, options.env);
  const installed = SCRIPT_NAMES.every((name) =>
    fs.existsSync(path.join(paths.binDir, name)),
  );

  let configured = false;
  if (fs.existsSync(paths.configPath)) {
    const text = fs.readFileSync(paths.configPath, "utf8");
    const lines = splitLinesPreserve(text);
    const headerIdx = lines.findIndex((line) => /^\s*\[terminal\]\s*(?:#.*)?$/.test(line));
    if (headerIdx !== -1) {
      for (let i = headerIdx + 1; i < lines.length; i += 1) {
        if (/^\s*\[/.test(lines[i])) break;
        if (/^\s*default_shell\s*=/.test(lines[i])) {
          const val = parseTomlQuotedString(lines[i].slice(lines[i].indexOf("=") + 1));
          if (val && (val === paths.shellPath || val.endsWith("/herdr-hc-shell"))) {
            configured = true;
            break;
          }
        }
      }
    }
  }

  let serviceState = "skipped";
  if (!options.skipExternal) {
    const svc = runProcess("systemctl", ["--user", "is-active", SERVICE_NAME], {
      env,
      timeout: 5000,
    });
    serviceState = svc.stdout.trim() || svc.stderr.trim() || "unknown";
  }

  return {
    installed,
    configured,
    serviceState,
    binDir: paths.binDir,
  };
}

export function formatInstallSummary(res) {
  const lines = [
    `Installed ${res.installedScripts.length} script(s) to ${path.dirname(res.installedScripts[0] || "")}`,
    `Config: ${res.configPath} (${res.configChanged ? "updated" : "already configured"})`,
  ];
  if (res.servicePath) {
    lines.push(`Systemd unit: ${res.servicePath} (status: ${res.systemdStatus})`);
  }
  for (const w of res.warnings) {
    lines.push(`Warning: ${w}`);
  }
  return lines.join("\n");
}

export function formatUninstallSummary(res) {
  const lines = [
    `Removed ${res.removedScripts.length} script(s)`,
    `Config restored: ${res.configRestored ? "yes" : "no change needed"}`,
    `Systemd unit removed: ${res.serviceRemoved ? "yes" : "no"}`,
  ];
  for (const w of res.warnings) {
    lines.push(`Warning: ${w}`);
  }
  return lines.join("\n");
}

export function formatHelp() {
  return [
    "pi-herdr-mobile-bridge — bridge Herdr TUI <-> herdr-core (hc) / Herdr Mobile App",
    "",
    "Usage:",
    "  /herdr-bridge [command] [options]           (in pi)",
    "  pi-herdr-mobile-bridge [command] [options]  (CLI)",
    "",
    "Commands:",
    "  status                     Show bridge service, pane mappings, and spaces (default)",
    "  install                    Install scripts, patch herdr config.toml, enable systemd unit",
    "  uninstall                  Disable service, unpatch config.toml, remove scripts",
    "  adopt                      Immediately proxy all unmapped herdr TUI panes",
    "  sync [--dry-run]           Run a single reconcile pass (sync-once)",
    "  prune [--dry-run]          Remove finished/orphan bridge terminals",
    "  bind <pane_id> <hc_term>   Manually bind a herdr pane to an hc terminal",
    "  unbind <hc_term>           Clear bridge labels from an hc terminal",
    "  restart                    Restart herdr-bridge.service",
    "  logs [--proxy] [--lines N] Show recent bridge.log (or proxy.log) lines (default 40)",
    "  self-test                  Run bundled herdr-bridge unit tests",
    "  help                       Show this help message",
  ].join("\n");
}

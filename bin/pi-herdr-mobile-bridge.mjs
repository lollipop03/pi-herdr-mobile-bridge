#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatHelp,
  formatInstallSummary,
  formatUninstallSummary,
  installBridge,
  runBridgeCommand,
  uninstallBridge,
} from "../lib/bridge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"),
);

const argv = process.argv.slice(2);
const cmd = argv[0] ?? "status";
const rest = argv.slice(1);

if (cmd === "help" || cmd === "--help" || cmd === "-h") {
  console.log(formatHelp());
  process.exit(0);
}

if (cmd === "--version" || cmd === "-v") {
  console.log(pkg.version);
  process.exit(0);
}

if (cmd === "install") {
  const res = installBridge();
  console.log(formatInstallSummary(res));
  process.exit(res.ok ? 0 : 1);
}

if (cmd === "uninstall") {
  const res = uninstallBridge();
  console.log(formatUninstallSummary(res));
  process.exit(res.ok ? 0 : 1);
}

const res = runBridgeCommand(cmd, rest);
if (res.stdout) process.stdout.write(res.stdout);
if (res.stderr) process.stderr.write(res.stderr);
if (!res.stdout && !res.stderr && res.text) {
  console.log(res.text);
}
process.exit(res.ok ? 0 : res.exitCode || 1);

import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  checkBridgeHealth,
  formatHelp,
  formatInstallSummary,
  formatUninstallSummary,
  installBridge,
  runBridgeCommand,
  uninstallBridge,
} from "../lib/bridge.mjs";

export const HERDR_BRIDGE_SUBCOMMANDS = [
  "status",
  "install",
  "uninstall",
  "adopt",
  "sync",
  "prune",
  "restart",
  "logs",
  "self-test",
  "help",
] as const;

export const herdrBridgeToolParameters = {
  type: "object",
  additionalProperties: false,
  properties: {
    action: {
      type: "string",
      enum: [
        "status",
        "install",
        "uninstall",
        "adopt",
        "sync",
        "prune",
        "restart",
        "logs",
        "self-test",
      ],
      description: "Bridge management action to run.",
    },
    dryRun: {
      type: "boolean",
      description: "Preview changes without modifying state (used by sync and prune).",
    },
    lines: {
      type: "integer",
      minimum: 1,
      maximum: 500,
      description: "Number of recent log lines to return (used by logs; default 40).",
    },
    proxyLog: {
      type: "boolean",
      description: "Read proxy.log instead of bridge.log (used by logs).",
    },
  },
  required: ["action"],
} as const;

type ToolParams = {
  action:
    | "status"
    | "install"
    | "uninstall"
    | "adopt"
    | "sync"
    | "prune"
    | "restart"
    | "logs"
    | "self-test";
  dryRun?: boolean;
  lines?: number;
  proxyLog?: boolean;
};

function parseCommandArgs(rawArgs: string): { subcommand: string; rest: string[] } {
  const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return { subcommand: "status", rest: [] };
  }
  return { subcommand: tokens[0], rest: tokens.slice(1) };
}

function executeAction(subcommand: string, rest: string[]): { ok: boolean; text: string } {
  if (subcommand === "help" || subcommand === "--help" || subcommand === "-h") {
    return { ok: true, text: formatHelp() };
  }
  if (subcommand === "install") {
    const res = installBridge();
    return { ok: res.ok, text: formatInstallSummary(res) };
  }
  if (subcommand === "uninstall") {
    const res = uninstallBridge();
    return { ok: res.ok, text: formatUninstallSummary(res) };
  }
  const res = runBridgeCommand(subcommand, rest);
  return { ok: res.ok, text: res.text };
}

function sendOutput(pi: ExtensionAPI, ctx: ExtensionCommandContext, ok: boolean, text: string) {
  try {
    pi.sendMessage(
      {
        customType: "herdr-bridge",
        content: text,
        display: true,
      },
      { triggerTurn: false },
    );
  } catch {
    ctx.ui.notify(text, ok ? "info" : "error");
    return;
  }
  const firstLine = text.split("\n")[0] || (ok ? "herdr-bridge done" : "herdr-bridge failed");
  ctx.ui.notify(firstLine, ok ? "info" : "error");
}

export default function herdrBridgeExtension(pi: ExtensionAPI) {
  pi.registerCommand("herdr-bridge", {
    description: "Manage the Herdr TUI <-> herdr-core (hc) mobile bridge",
    getArgumentCompletions(argumentPrefix: string) {
      const trimmed = argumentPrefix.trimStart();
      if (trimmed.includes(" ")) {
        return null;
      }
      const matches = HERDR_BRIDGE_SUBCOMMANDS.filter((cmd) => cmd.startsWith(trimmed));
      if (matches.length === 0) {
        return null;
      }
      return matches.map((cmd) => ({ value: cmd, label: cmd }));
    },
    async handler(args: string, ctx: ExtensionCommandContext) {
      const { subcommand, rest } = parseCommandArgs(args);
      const { ok, text } = executeAction(subcommand, rest);
      sendOutput(pi, ctx, ok, text);
    },
  });

  pi.registerTool({
    name: "herdr_bridge",
    label: "Herdr Bridge",
    description:
      "Inspect, install, uninstall, sync, prune, restart, test, or read logs for the Herdr TUI <-> herdr-core (hc) mobile bridge.",
    promptSnippet:
      "Manage the Herdr TUI <-> herdr-core (hc) mobile bridge (status, install, uninstall, adopt, sync, prune, restart, logs, self-test).",
    promptGuidelines: [
      "Use herdr_bridge when the user asks to check status, install, uninstall, sync, adopt panes, prune orphans, restart, run self-tests, or inspect logs for the Herdr mobile bridge.",
      "Prefer dryRun=true first when asked to preview sync or prune changes.",
    ],
    parameters: herdrBridgeToolParameters as any,
    async execute(_toolCallId: string, params: ToolParams, signal?: AbortSignal) {
      if (signal?.aborted) {
        return {
          content: [{ type: "text", text: "herdr_bridge cancelled." }],
          details: { ok: false, cancelled: true },
        };
      }
      const rest: string[] = [];
      if (params.dryRun && (params.action === "sync" || params.action === "prune")) {
        rest.push("--dry-run");
      }
      if (params.action === "logs") {
        if (params.proxyLog) rest.push("--proxy");
        if (typeof params.lines === "number") rest.push("--lines", String(params.lines));
      }
      const { ok, text } = executeAction(params.action, rest);
      return {
        content: [{ type: "text", text }],
        details: { ok, action: params.action },
      };
    },
  });

  pi.on("session_start", async (_event, ctx) => {
    try {
      if (!process.env.HERDR_PANE_ID) {
        return;
      }
      const health = checkBridgeHealth({ skipExternal: true });
      if (!health.installed) {
        ctx.ui.notify(
          "Herdr TUI detected, but herdr-bridge is not installed. Run /herdr-bridge install to connect mobile.",
          "info",
        );
      }
    } catch {
      // Never break pi startup.
    }
  });
}

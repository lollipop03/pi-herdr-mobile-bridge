---
name: herdr-bridge
description: Manage the Herdr TUI <-> herdr-core (hc) / Herdr Mobile App bridge from pi. Use when installing, checking status, adopting panes, syncing workspaces, pruning orphan terminals, restarting, testing, or reading bridge logs.
---

# Herdr Bridge

Use this skill when the user wants to manage or troubleshoot the bridge connecting Ubuntu `herdr` TUI workspaces/tabs/panes with `herdr-core` (`hc`) and the Herdr Mobile App.

## Slash Commands

```text
/herdr-bridge status
/herdr-bridge install
/herdr-bridge uninstall
/herdr-bridge adopt
/herdr-bridge sync [--dry-run]
/herdr-bridge prune [--dry-run]
/herdr-bridge restart
/herdr-bridge logs [--proxy] [--lines N]
/herdr-bridge self-test
/herdr-bridge help
```

## Tool

The extension also exposes the `herdr_bridge` tool with actions:
`status`, `install`, `uninstall`, `adopt`, `sync`, `prune`, `restart`, `logs`, `self-test`.

- Use `dryRun: true` with `sync` or `prune` to preview changes safely.
- Use `proxyLog: true` with `logs` to read `proxy.log` instead of `bridge.log`.
- Use `lines` (1-500, default 40) to control how many recent log lines are read.

## Notes

- Running `/herdr-bridge install` copies the 4 bridge scripts into `~/.local/bin/`, backs up and patches `~/.config/herdr/config.toml` (`[terminal] default_shell` and `new_cwd = "home"` when unset or `"follow"`), and installs/enables `herdr-bridge.service` under systemd user units.
- Running `/herdr-bridge uninstall` disables/removes `herdr-bridge.service`, removes `default_shell` if it points to `herdr-hc-shell`, and removes the installed scripts.

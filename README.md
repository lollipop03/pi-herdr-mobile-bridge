# pi-herdr-mobile-bridge

A zero-dependency `pi` extension and CLI installer that bridges **Ubuntu `herdr` TUI** workspaces/tabs/panes with **`herdr-core` (`hc`)** and the **Herdr Mobile App**.

## Features

- **Two-way workspace, tab, and split sync** between `herdr` TUI and the Herdr Mobile App (preserves original mobile space IDs without duplicates or flickering).
- **Live pane proxying** (`herdr-pane-proxy`) for already-opened non-`hc` TUI panes with on-demand `observe` ↔ `control --takeover`, raw input forwarding, resize support, and alternate-screen handling.
- **Native `hc` shell wrapper & attach** (`herdr-hc-shell`, `herdr-hc-attach`) with live CWD/git-branch tracking via OSC 7 and `new_cwd = "home"` default.
- **Agent status forwarding** from `hc` OSC 7501 statuses into `herdr` TUI status icons.
- **Bundled `pi` extension** providing `/herdr-bridge` commands, the `herdr_bridge` tool, and a `herdr-bridge` skill.

## Prerequisites

- Linux with systemd user session (optional for manual runs)
- `herdr` TUI
- `herdr-core` (`hc`)
- `python3`
- Node.js `>=20`

## Installation

Install the `pi` package from GitHub or npm:

```bash
pi install git:github.com/lollipop03/pi-herdr-mobile-bridge
# or from npm:
pi install npm:pi-herdr-mobile-bridge
```

Then install the bridge scripts, patch `~/.config/herdr/config.toml`, and enable `herdr-bridge.service`:

```text
/herdr-bridge install
```

Or via the bundled CLI:

```bash
pi-herdr-mobile-bridge install
```

## Commands

| Command | Description |
| --- | --- |
| `/herdr-bridge status` | Show systemd status, mapped panes, and `herdr-app` spaces |
| `/herdr-bridge install` | Install scripts to `~/.local/bin/`, patch `config.toml`, enable systemd service |
| `/herdr-bridge uninstall` | Disable/remove service, unpatch `config.toml`, remove scripts |
| `/herdr-bridge adopt` | Immediately proxy all unmapped `herdr` TUI panes |
| `/herdr-bridge sync [--dry-run]` | Run a single reconcile pass (`sync-once`) |
| `/herdr-bridge prune [--dry-run]` | Remove finished or orphan bridge terminals |
| `/herdr-bridge bind <pane_id> <hc_term>` | Manually bind a `herdr` pane to an `hc` terminal |
| `/herdr-bridge unbind <hc_term>` | Clear bridge labels from an `hc` terminal |
| `/herdr-bridge restart` | Restart `herdr-bridge.service` |
| `/herdr-bridge logs [--proxy] [--lines N]` | Show recent `bridge.log` (or `proxy.log`) lines |
| `/herdr-bridge self-test` | Run bundled `herdr-bridge` unit tests |
| `/herdr-bridge help` | Show help message |

## Uninstall

```text
/herdr-bridge uninstall
```

Then optionally remove the `pi` package with `pi remove git:github.com/lollipop03/pi-herdr-mobile-bridge` (or `pi remove npm:pi-herdr-mobile-bridge`).

## License

MIT

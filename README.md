# AgentsHub

Tabs for your local AI agent sessions (`claude`, `agy`, any shell). A small daemon owns the sessions, so they keep running when the UI is closed. See [PLAN.md](PLAN.md).

> **Alpha.** AgentsHub works day to day on Linux, but expect rough edges and changes between versions. Linux only (x86_64) for now.

## Install

Download from the [latest release](https://github.com/julesazema/AgentsHub/releases/latest):

| System | How | Updates |
|---|---|---|
| Ubuntu, Debian, Mint… | `sudo apt install ./AgentsHub_<version>_amd64.deb` | from the app (asks for your password) |
| Arch, Manjaro, EndeavourOS… | `paru -S agentshub-bin` (AUR), or the release's `PKGBUILD` with `makepkg -si` | your AUR helper (`paru -Syu`); the app tells you when a version is out |
| Any other distribution | the `.AppImage`: `chmod +x AgentsHub_*.AppImage` and run it | from the app |

Each package contains the app, the daemon (`agentshubd`) and the CLI (`ahub`). The AppImage copies the daemon and the CLI to `~/.local/share/agentshub/bin/<version>/` (the daemon outlives the app).

**Updates.** The app checks the GitHub releases at startup and every 6 hours (Settings → Updates), and shows "Update to x.y.z" in the status bar. Updates are signed. Your sessions keep running during an update: afterwards the status bar offers to restart the daemon, and sessions then resume their conversations.

Requirements: the agents you want to run (`claude`, `agy`) and `git`. The tray icon needs AppIndicator support (on GNOME, the "AppIndicator and KStatusNotifierItem Support" extension).

## Build

```sh
cargo build --release   # target/release/{agentshubd,ahub}
cargo test --workspace
```

## Desktop app

One-time system packages:

```sh
# Ubuntu / Debian
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev libxdo-dev
# Arch
sudo pacman -S --needed webkit2gtk-4.1 gtk3 libayatana-appindicator librsvg xdotool base-devel
```

```sh
cargo build -p agentshubd -p ahub     # the app starts target/debug/agentshubd itself
cd apps/desktop && npm install && npx tauri dev
npm test                              # UI logic tests (split-pane layout), from apps/desktop
```

Closing the window keeps AgentsHub in the tray (configurable in Settings); quitting from the tray menu leaves the sessions running in the daemon, and the next launch reattaches to them. Desktop notifications tell you when an agent finishes or waits for you; click one to open the session. If the window stays blank on Wayland, try `WEBKIT_DISABLE_DMABUF_RENDERER=1 npx tauri dev`.

## CLI (`ahub`)

The daemon starts automatically on first use (log: `~/.local/state/agentshub/daemon.log`).

```sh
ahub new claude -a                # start claude here and attach (Ctrl+] detaches)
ahub new agy -C ~/code/x          # start agy in another folder, in the background
ahub new shell -- htop            # any command
ahub new -p "Opus plan" -a        # start from a saved profile
ahub profiles                     # list profiles (~/.config/agentshub/profiles.toml)
ahub ls                           # status; `*` = needs your attention
ahub attach <id-prefix|name>
ahub send <session> "run the tests"
ahub tail <session>               # print recent output without attaching
ahub kill <session> && ahub rm <session>
ahub shutdown                     # stop the daemon and all sessions (e.g. after an upgrade)
ahub convs [--agent claude] [-C dir]  # conversations on this computer (resume: ahub new claude -r <id>)
ahub history <session>            # what the agent did: prompts, tools, turns
ahub agy-hooks on|off|status      # precise agy status via ~/.gemini/config/hooks.json (opt-in)
ahub new claude -w fix/login      # in a new git worktree + branch (next to the repo, in <repo>.worktrees/)
ahub wt ls                        # AgentsHub worktrees: uncommitted changes, commits ahead/behind
ahub wt merge fix/login -m "msg"  # commit leftovers, merge into the base branch, delete (--keep to keep)
ahub wt rm fix/login [--force]    # delete worktree + branch (refuses to lose work without --force)
```

## Profiles

`~/.config/agentshub/profiles.toml` holds the launch profiles. You can edit them in the app (New session → Edit profiles…) or by hand:

```toml
[[profile]]
name = "Opus plan"
agent = "claude"          # claude | agy | custom
model = "opus"            # passed as --model
args = ["--permission-mode", "plan"]

[[profile]]
name = "htop"
agent = "custom"
command = ["htop"]
[profile.env]
TERM = "xterm-256color"
```

claude sessions report their status through per-session hooks (`claude --settings`); your own Claude settings are never modified. Other agents use output heuristics.

## Layout

- `crates/protocol`: wire format (length-prefixed JSON and binary frames over a Unix socket), plus the async client
- `crates/daemon`: `agentshubd` (PTYs, scrollback ring buffer, status engine)
- `crates/cli`: `ahub` (CLI and hook relay)
- `apps/desktop`: Tauri 2 app (`src-tauri/` is the bridge to the daemon, `src/` is the React UI)

## Releasing

1. Bump `version` in `Cargo.toml` (`[workspace.package]`; the app takes its version from there) and commit.
2. `git tag -a v0.2.0 -m "What changed (shown in the app's update dialog)"` and `git push --follow-tags`.
3. `.github/workflows/release.yml` tests, builds and signs the `.deb` and the AppImage, and publishes them with `latest.json` (read by installed copies) and the `PKGBUILD` (copy it to the AUR repository `agentshub-bin`, with `makepkg --printsrcinfo > .SRCINFO`).

The updater key pair: the public key is in `tauri.conf.json`; the private key must be in the repository secret `TAURI_SIGNING_PRIVATE_KEY` (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, empty if none). Losing it means installed copies can no longer update themselves.

## License

MIT

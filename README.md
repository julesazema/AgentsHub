# AgentsHub

Tabs for your local AI agent sessions (`claude`, `agy`, any shell). A small daemon owns the sessions, so they keep running when the UI is closed. See [PLAN.md](PLAN.md).

## Build

```sh
cargo build --release   # target/release/{agentshubd,ahub}
cargo test --workspace
```

## Desktop app

One-time system packages (Ubuntu):

```sh
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev libxdo-dev
```

```sh
cargo build -p agentshubd -p ahub     # the app starts target/debug/agentshubd itself
cd apps/desktop && npm install && npx tauri dev
```

Closing the window leaves the sessions running; the next launch reattaches to them. If the window stays blank on Wayland, try `WEBKIT_DISABLE_DMABUF_RENDERER=1 npx tauri dev`.

## CLI (`ahub`)

The daemon starts automatically on first use (log: `~/.local/state/agentshub/daemon.log`).

```sh
ahub new claude -a                # start claude here and attach (Ctrl+] detaches)
ahub new agy -C ~/code/x          # start agy in another folder, in the background
ahub new shell -- htop            # any command
ahub ls                           # status; `*` = needs your attention
ahub attach <id-prefix|name>
ahub send <session> "run the tests"
ahub tail <session>               # print recent output without attaching
ahub kill <session> && ahub rm <session>
```

claude sessions report their status through per-session hooks (`claude --settings`); your own Claude settings are never modified. Other agents use output heuristics.

## Layout

- `crates/protocol`: wire format (length-prefixed JSON and binary frames over a Unix socket), plus the async client
- `crates/daemon`: `agentshubd` (PTYs, scrollback ring buffer, status engine)
- `crates/cli`: `ahub` (CLI and hook relay)
- `apps/desktop`: Tauri 2 app (`src-tauri/` is the bridge to the daemon, `src/` is the React UI)

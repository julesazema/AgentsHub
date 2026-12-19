// Pastre's updates. The daemon looks for new versions, downloads them, checks
// their signature and installs them (crates/daemon/src/updates.rs), so that a
// phone can follow and start them too. The app offers each once (UpdateDialog),
// installs a downloaded one when it starts (automatic updates), restarts into
// the new version, and shows what's new once.

import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import { useEffect } from "react";
import { forgetSession, launch } from "./actions";
import { restartDaemon, updates } from "./daemon";
import { IS_DESKTOP } from "./platform";
import type { UpdateState } from "./protocol";
import { useApp, type AppState } from "./store";

/** The last version whose "What's new" this device showed. */
const SEEN_KEY = "pastre.seenVersion";
/** The last version this device offered: "Later" is not asked again. */
const OFFERED_KEY = "pastre.offeredVersion";
/** Automatic updates install when the app starts: a ready update found this soon after launch. */
const LAUNCH_MS = 60_000;

let launchDecided = false;
let daemonRestarted = false;

export function offerUpdate() {
  useApp.setState({ updateDialog: "offer" });
}

export function installUpdate() {
  updates({ action: "install" })
    .then((update) => useApp.setState({ update }))
    .catch((e) => useApp.setState({ toast: `Update failed: ${e}` }));
}

export async function checkForUpdate(): Promise<UpdateState> {
  const update = await updates({ action: "check" });
  useApp.setState({ update });
  return update;
}

export function updateSettings(settings: { check?: boolean; auto?: boolean }) {
  updates({ action: "settings", ...settings })
    .then((update) => useApp.setState({ update }))
    .catch((e) => useApp.setState({ toast: `Could not change the update settings: ${e}` }));
}

/** Follows the daemon's update state for the whole app (desktop and phone). */
export function useUpdates() {
  useEffect(() => useApp.subscribe(follow), []);
}

function follow(s: AppState, prev: AppState) {
  // A browser runs the daemon's own UI: once the daemon restarted into another version, load it.
  if (!IS_DESKTOP && prev.daemonVersion && s.daemonVersion && s.daemonVersion !== prev.daemonVersion) {
    location.reload();
    return;
  }
  if (IS_DESKTOP) restartAnOlderDaemon(s);
  const update = s.update;
  if (!update || update === prev.update) return;
  const phase = update.phase;
  const was = prev.update?.phase.phase;

  if (phase.phase === "installed") {
    if (was === "installed") return;
    // The app restarts into the new version (once the daemon restarted into its own).
    const version = update.last_installed?.version;
    if (IS_DESKTOP && version !== s.appVersion) {
      useApp.setState({ toast: `Pastre ${version} is installed: restarting…` });
      window.setTimeout(() => invoke("restart_app").catch(() => {}), 1500);
    } else if (!IS_DESKTOP) {
      useApp.setState({ toast: `Pastre ${version} is installed: it restarts on the computer…` });
    }
    return;
  }

  if (IS_DESKTOP && !launchDecided) {
    launchDecided = true;
    if (update.auto && phase.phase === "ready" && update.available && performance.now() < LAUNCH_MS) {
      // Nothing to offer: the next states may still say it is ready.
      localStorage.setItem(OFFERED_KEY, update.available.version);
      useApp.setState({ toast: `Updating Pastre to ${update.available.version}…` });
      installUpdate();
      return;
    }
  }

  offerOnce(update);

  const installed = update.last_installed;
  if (installed && installed.version === update.current && localStorage.getItem(SEEN_KEY) !== installed.version) {
    localStorage.setItem(SEEN_KEY, installed.version);
    if (!s.updateDialog) useApp.setState({ updateDialog: "whats-new" });
  }

  if (IS_DESKTOP && phase.phase === "failed" && was === "installing" && update.kind === "aur" && update.available) {
    offerTerminal(update.available.version, phase.message);
  }
}

/**
 * A new version found while the app runs, offered once (the status bar keeps its
 * button): in its dialog when the app just opened, else in a message at the bottom,
 * which takes nothing from what is being typed.
 */
function offerOnce({ available, phase, auto, kind }: UpdateState) {
  if (!IS_DESKTOP || !available || !kind || kind === "dev") return;
  if (phase.phase !== "ready" && (auto || phase.phase !== "idle")) return;
  if (localStorage.getItem(OFFERED_KEY) === available.version) return;
  localStorage.setItem(OFFERED_KEY, available.version);
  const { updateDialog, confirm, settingsOpen } = useApp.getState();
  if (updateDialog === "offer") return;
  if (performance.now() < LAUNCH_MS && !updateDialog && !confirm && !settingsOpen) return offerUpdate();
  useApp.setState({ toast: { text: `Pastre ${available.version} is available`, action: { label: "See and install", run: offerUpdate } } });
}

/**
 * One step: once an update installed the app, the daemon follows it (an
 * AppImage's daemon runs from its own copy; a package's restarts by itself).
 * The AgentsHub daemon (before 0.2.0) too: Pastre's takes its sessions over.
 * Its sessions stop, then resume their conversations.
 */
function restartAnOlderDaemon(s: AppState) {
  const { connection, appVersion, daemonVersion, update } = s;
  if (daemonRestarted || connection !== "connected" || !appVersion || !daemonVersion || appVersion === daemonVersion) return;
  const updated = update?.last_installed?.version === appVersion;
  const agentsHub = olderThan(daemonVersion, "0.2.0");
  if (!updated && !agentsHub) return;
  daemonRestarted = true;
  restartDaemon().catch((e) => useApp.setState({ connectionError: String(e) }));
}

export function olderThan(version: string, than: string): boolean {
  const parse = (v: string) => v.split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const [a, b] = [parse(version), parse(than)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

const INSTALL_COMMAND = "curl -fsSL https://raw.githubusercontent.com/julesazema/pastre/main/install.sh | sh";

/** Arch, when the update could not be installed from the app: the install script, in a terminal tab. */
function offerTerminal(version: string, error: string) {
  useApp.setState({
    updateDialog: null,
    confirm: {
      title: "Update in a terminal instead?",
      body: `Pastre could not install ${version} by itself: ${error}\n\nThe install script can run in a new terminal tab, with your AUR helper or makepkg: type your password there when asked.`,
      confirmLabel: "Update in a terminal",
      onConfirm: () => {
        updateInTerminal(version).catch((e) => useApp.setState({ toast: `Update failed: ${e}` }));
      },
    },
  });
}

/**
 * The install script runs in a terminal tab, where pacman asks for the
 * password. Once it succeeds, the tab closes and the app offers to restart;
 * if it fails, the tab stays open to show why.
 */
async function updateInTerminal(version: string) {
  const session = await launch({
    agent: "custom",
    cwd: await homeDir(),
    name: `Update to ${version}`,
    command: ["sh", "-c", INSTALL_COMMAND],
  });
  const off = useApp.subscribe((s) => {
    const now = s.sessions[session.id];
    if (now && now.status !== "exited") return;
    off();
    if (now?.exit_code !== 0) return;
    forgetSession(session.id);
    useApp.setState({
      confirm: {
        title: `Pastre ${version} is installed`,
        body: "Restart the app to use it.",
        confirmLabel: "Restart Pastre",
        onConfirm: () => {
          invoke("restart_app").catch((e) => useApp.setState({ toast: `Could not restart: ${e}` }));
        },
      },
    });
  });
}

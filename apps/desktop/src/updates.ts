// New versions: checked at startup and every few hours (Settings → Updates),
// offered from the status bar. See src-tauri/src/updates.rs.
import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import { closeSession, launch } from "./actions";
import { useEffect } from "react";
import { getSettings } from "./daemon";
import { useApp } from "./store";

export interface UpdateInfo {
  version: string;
  current: string;
  notes: string | null;
  /** How this copy is updated: by the app (appimage, deb) or by the AUR helper. */
  kind: "appimage" | "deb" | "aur" | "dev";
  url: string;
}

const FIRST_CHECK_MS = 10_000;
const EVERY_MS = 6 * 3600_000;

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const info = await invoke<UpdateInfo | null>("check_update");
  useApp.setState({ update: info });
  return info;
}

/** Quiet background checks; failures (offline) are ignored. */
export function useUpdateChecks() {
  useEffect(() => {
    const run = () =>
      getSettings()
        .then((s) => (s.check_updates ? checkForUpdate() : null))
        .catch(() => {});
    const first = window.setTimeout(run, FIRST_CHECK_MS);
    const every = window.setInterval(run, EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, []);
}

function notesExcerpt(notes: string | null): string {
  const text = (notes ?? "").trim();
  return text ? `\n\n${text.length > 600 ? `${text.slice(0, 600)}…` : text}` : "";
}

const INSTALL_COMMAND = "curl -fsSL https://raw.githubusercontent.com/julesazema/AgentsHub/main/install.sh | sh";

/**
 * Arch: pacman updates the package, with the user's password, so the install
 * script runs in a terminal tab. Once it succeeds, the tab closes and the app
 * offers to restart; if it fails, the tab stays open to show why.
 */
async function updateInTerminal(info: UpdateInfo) {
  const session = await launch({
    agent: "custom",
    cwd: await homeDir(),
    name: `Update to ${info.version}`,
    command: ["sh", "-c", INSTALL_COMMAND],
  });
  const off = useApp.subscribe((s) => {
    const now = s.sessions[session.id];
    if (now && now.status !== "exited") return;
    off();
    if (now?.exit_code !== 0) return;
    closeSession(session.id);
    useApp.setState({
      update: null,
      confirm: {
        title: `AgentsHub ${info.version} is installed`,
        body: "Restart the app to use it. Your sessions keep running in the daemon.",
        confirmLabel: "Restart AgentsHub",
        onConfirm: () => {
          invoke("restart_app").catch((e) => useApp.setState({ toast: `Could not restart: ${e}` }));
        },
      },
    });
  });
}

/** Asks before installing (on Arch, in a terminal tab). */
export function offerUpdate(info: UpdateInfo) {
  const notes = notesExcerpt(info.notes);
  if (info.kind === "aur") {
    useApp.setState({
      confirm: {
        title: `Update AgentsHub to ${info.version}?`,
        body: `The update runs in a new terminal tab, with your AUR helper or makepkg: type your password there when asked. Your sessions keep running in the daemon.${notes}`,
        confirmLabel: "Update in a terminal",
        onConfirm: () => {
          updateInTerminal(info).catch((e) => useApp.setState({ toast: `Update failed: ${e}` }));
        },
      },
    });
    return;
  }
  const how =
    info.kind === "deb"
      ? "The new package is installed with your password (pkexec), then AgentsHub restarts."
      : "AgentsHub downloads it, checks its signature and restarts.";
  useApp.setState({
    confirm: {
      title: `Update AgentsHub to ${info.version}?`,
      body: `${how} Your sessions keep running in the daemon.${notes}`,
      confirmLabel: "Update and restart",
      onConfirm: () => {
        useApp.setState({ toast: `Downloading AgentsHub ${info.version}…` });
        invoke("install_update").catch((e) => useApp.setState({ toast: `Update failed: ${e}` }));
      },
    },
  });
}

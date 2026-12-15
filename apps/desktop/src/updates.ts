// New versions: checked at startup and every few hours (Settings → Updates),
// offered from the status bar. See src-tauri/src/updates.rs.
import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import { forgetSession, launch } from "./actions";
import { useEffect } from "react";
import { getSettings } from "./daemon";
import { IS_DESKTOP } from "./platform";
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
    if (!IS_DESKTOP) return; // a browser gets the daemon's UI, updated with the app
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
 * Arch, the fallback: the install script runs in a terminal tab, where pacman
 * asks for the password. Once it succeeds, the tab closes and the app offers to
 * restart; if it fails, the tab stays open to show why.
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
    forgetSession(session.id);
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

/** Asks before installing. */
export function offerUpdate(info: UpdateInfo) {
  const notes = notesExcerpt(info.notes);
  const how =
    info.kind === "appimage"
      ? "AgentsHub downloads it, checks its signature and restarts."
      : info.kind === "aur"
        ? "AgentsHub downloads it, checks its signature, builds the package and installs it with pacman (asks for your password), then restarts."
        : "The new package is installed with your password (pkexec), then AgentsHub restarts.";
  useApp.setState({
    confirm: {
      title: `Update AgentsHub to ${info.version}?`,
      body: `${how} Your sessions keep running in the daemon.${notes}`,
      confirmLabel: "Update and restart",
      onConfirm: () => {
        useApp.setState({ toast: `Downloading AgentsHub ${info.version}…` });
        invoke("install_update").catch((e) => {
          if (e === "cancelled") {
            useApp.setState({ toast: "Update cancelled." });
          } else if (info.kind === "aur") {
            offerTerminal(info, String(e));
          } else {
            useApp.setState({ toast: `Update failed: ${e}` });
          }
        });
      },
    },
  });
}

/** Arch, when the update could not be installed from the app: the install script, in a terminal tab. */
function offerTerminal(info: UpdateInfo, error: string) {
  useApp.setState({
    confirm: {
      title: "Update in a terminal instead?",
      body: `AgentsHub could not install ${info.version} by itself: ${error}\n\nThe install script can run in a new terminal tab, with your AUR helper or makepkg: type your password there when asked.`,
      confirmLabel: "Update in a terminal",
      onConfirm: () => {
        updateInTerminal(info).catch((e) => useApp.setState({ toast: `Update failed: ${e}` }));
      },
    },
  });
}

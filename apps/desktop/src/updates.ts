// New versions: checked at startup and every few hours (Settings → Updates),
// offered from the status bar. See src-tauri/src/updates.rs.
import { invoke } from "@tauri-apps/api/core";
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

/** Asks before installing; on Arch, says how to update instead. */
export function offerUpdate(info: UpdateInfo) {
  const notes = notesExcerpt(info.notes);
  if (info.kind === "aur") {
    useApp.setState({
      confirm: {
        title: `AgentsHub ${info.version} is available`,
        body: `Run the install command again: "curl -fsSL https://raw.githubusercontent.com/julesazema/AgentsHub/main/install.sh | sh". If you installed agentshub-bin from the AUR, use your AUR helper instead ("paru -Syu" or "yay -Syu").${notes}`,
        confirmLabel: "OK",
        onConfirm: () => {},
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

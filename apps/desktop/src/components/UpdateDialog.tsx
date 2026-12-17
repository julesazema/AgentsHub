import { IS_DESKTOP } from "../platform";
import type { UpdateState } from "../protocol";
import { useApp } from "../store";
import { installUpdate } from "../updates";
import { Markdown } from "./Markdown";
import { Modal } from "./Modal";

/** A new version before installing it (its notes, then "Install and restart"), or what's new once installed. */
export function UpdateDialog() {
  const mode = useApp((s) => s.updateDialog);
  const update = useApp((s) => s.update);
  if (!mode || !update) return null;
  const close = () => useApp.setState({ updateDialog: null });

  if (mode === "whats-new") {
    const release = update.last_installed;
    if (!release) return null;
    return (
      <Modal title={`What's new in Pastre ${release.version}`} onClose={close} className="update-dialog">
        <Notes text={release.notes} />
        <div className="modal-actions">
          <button className="primary" onClick={close}>
            OK
          </button>
        </div>
      </Modal>
    );
  }

  const release = update.available;
  const phase = update.phase;
  const busy = phase.phase === "installing" || phase.phase === "installed";
  return (
    <Modal title={release ? `Pastre ${release.version}` : "Pastre is up to date"} onClose={close} className="update-dialog">
      {release ? (
        <>
          <p className="muted small">You have {update.current}. What's new:</p>
          <Notes text={release.notes} />
          <p className={`update-status${phase.phase === "failed" ? " error" : " muted small"}`}>{status(update)}</p>
        </>
      ) : (
        <p className="muted">You have the latest version, {update.current}.</p>
      )}
      <div className="modal-actions">
        <button onClick={close}>{release ? "Later" : "OK"}</button>
        {release && (
          <button className="primary" disabled={busy || update.kind === "dev" || !update.kind} onClick={installUpdate}>
            {phase.phase === "failed" ? "Try again" : "Install and restart"}
          </button>
        )}
      </div>
    </Modal>
  );
}

function Notes({ text }: { text: string }) {
  return <div className="update-notes">{text.trim() ? <Markdown text={text} /> : <p className="muted">No notes for this version.</p>}</div>;
}

function status(update: UpdateState): string {
  const phase = update.phase;
  switch (phase.phase) {
    case "downloading":
      return `Downloading… ${phase.percent}%`;
    case "installing":
      return "Installing…";
    case "installed":
      return "Installed: Pastre restarts.";
    case "failed":
      return `The update failed: ${phase.message}`;
  }
  if (!update.kind) return "Open Pastre on the computer once, so it knows how it is installed.";
  if (update.kind === "dev") return "A development build: it is not updated.";
  const where = IS_DESKTOP ? "" : " on the computer";
  const how =
    update.kind === "appimage"
      ? "replaces the AppImage"
      : update.kind === "aur"
        ? "builds the Arch package from the signed release and installs it, with no password"
        : "installs the signed package, with no password";
  return `Pastre ${how}${where}, then restarts. Sessions stop for a moment and resume their conversations.`;
}

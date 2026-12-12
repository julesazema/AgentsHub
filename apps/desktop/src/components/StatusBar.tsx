import { AGENT_LABEL } from "../protocol";
import { useApp } from "../store";
import { statusLabel } from "./StatusDot";

export function StatusBar() {
  const connection = useApp((s) => s.connection);
  const version = useApp((s) => s.daemonVersion);
  const error = useApp((s) => s.connectionError);
  const info = useApp((s) => (s.active ? s.sessions[s.active] : undefined));
  const waiting = useApp((s) => Object.values(s.sessions).filter((x) => x.attention || x.status === "waiting").length);

  const connectionText =
    connection === "connected"
      ? `agentshubd ${version ?? ""}`
      : connection === "connecting"
        ? "Connecting to agentshubd…"
        : `Reconnecting to agentshubd…${error ? ` (${error})` : ""}`;

  return (
    <footer className="statusbar">
      <span className={`conn ${connection}`} title={error ?? undefined}>
        <span className="conn-dot" />
        {connectionText}
      </span>
      {info && (
        <span className="session-meta">
          {AGENT_LABEL[info.agent]} · {statusLabel(info.status)}
          {info.detail ? ` — ${info.detail}` : ""}
          <span className="muted"> · {info.cwd}</span>
          <span className="muted">
            {" "}
            · {info.cols}×{info.rows}
          </span>
        </span>
      )}
      <span className="spacer" />
      {waiting > 0 && (
        <span className="attention-count" title="Ctrl+Shift+J jumps to the next one">
          {waiting} need{waiting === 1 ? "s" : ""} you
        </span>
      )}
      <span className="muted">Ctrl+Shift+P commands</span>
    </footer>
  );
}

import { closeSession, quickLaunch, restartSession } from "../actions";
import type { SessionInfo } from "../protocol";
import { useApp } from "../store";

export function EmptyState() {
  const profiles = useApp((s) => s.profiles);
  return (
    <div className="empty-state">
      <h1>No sessions</h1>
      <p>Start an agent in a project folder. Sessions keep running when this window is closed.</p>
      <div className="empty-actions">
        <button className="primary" onClick={() => useApp.setState({ launcherOpen: true })}>
          New session… <kbd>Ctrl+Shift+T</kbd>
        </button>
        {profiles.slice(0, 3).map((p) => (
          <button key={p.name} onClick={() => void quickLaunch(p)} title="In the most recent folder">
            {p.name}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ExitedBanner({ info }: { info: SessionInfo }) {
  const canResume = Boolean(info.agent_session_id);
  return (
    <div className="exited-banner">
      <span>
        {info.interrupted
          ? "Stopped when AgentsHub's daemon stopped (restart or reboot)."
          : `Process exited${info.exit_code !== null ? ` with code ${info.exit_code}` : ""}.`}
      </span>
      <button className="primary" onClick={() => restartSession(info.id)}>
        {canResume ? "Resume conversation" : "Restart"}
      </button>
      <button onClick={() => closeSession(info.id)}>Close</button>
    </div>
  );
}

import { closeSession, quickLaunch, recentDirs, restartSession } from "../actions";
import type { SessionInfo } from "../protocol";
import { useApp } from "../store";

export function EmptyState() {
  const hasRecent = recentDirs().length > 0;
  return (
    <div className="empty-state">
      <h1>No sessions</h1>
      <p>Start an agent in a project folder. Sessions keep running when this window is closed.</p>
      <div className="empty-actions">
        <button className="primary" onClick={() => useApp.setState({ launcherOpen: true })}>
          New session… <kbd>Ctrl+Shift+T</kbd>
        </button>
        {hasRecent && (
          <>
            <button onClick={() => quickLaunch("claude")}>Claude in last folder</button>
            <button onClick={() => quickLaunch("agy")}>agy in last folder</button>
          </>
        )}
      </div>
    </div>
  );
}

export function ExitedBanner({ info }: { info: SessionInfo }) {
  const canResume = Boolean(info.agent_session_id);
  return (
    <div className="exited-banner">
      <span>
        Process exited{info.exit_code !== null ? ` with code ${info.exit_code}` : ""}.
      </span>
      <button className="primary" onClick={() => restartSession(info.id)}>
        {canResume ? "Resume conversation" : "Restart"}
      </button>
      <button onClick={() => closeSession(info.id)}>Close tab</button>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { closeSession } from "../actions";
import { request } from "../daemon";
import type { SessionInfo } from "../protocol";
import { useApp } from "../store";
import { StatusDot } from "./StatusDot";

export function TabBar() {
  const order = useApp((s) => s.order);
  const sessions = useApp((s) => s.sessions);
  const active = useApp((s) => s.active);
  const activate = useApp((s) => s.activate);

  return (
    <div className="tabbar" role="tablist">
      {order.map((id, i) => {
        const info = sessions[id];
        if (!info) return null;
        return <Tab key={id} info={info} index={i} active={id === active} onSelect={() => activate(id)} />;
      })}
      <button
        className="tab-new"
        title="New session (Ctrl+Shift+T)"
        onClick={() => useApp.setState({ launcherOpen: true })}
      >
        +
      </button>
      <span className="tabbar-spacer" />
      <button className="tab-settings" title="Settings" aria-label="Settings" onClick={() => useApp.setState({ settingsOpen: true })}>
        ⚙
      </button>
    </div>
  );
}

function Tab({ info, index, active, onSelect }: { info: SessionInfo; index: number; active: boolean; onSelect: () => void }) {
  const renaming = useApp((s) => s.renaming === info.id);
  const classes = ["tab", active && "active", info.attention && "attention", info.status === "exited" && "exited"]
    .filter(Boolean)
    .join(" ");
  const hint = index < 9 ? ` (Alt+${index + 1})` : "";
  return (
    <div
      className={classes}
      role="tab"
      aria-selected={active}
      title={`${info.name} — ${info.status}${info.detail ? `: ${info.detail}` : ""}${info.worktree ? `\nworktree: ${info.worktree.branch}` : ""}${hint}`}
      onMouseDown={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          closeSession(info.id);
        }
      }}
      onClick={onSelect}
      onDoubleClick={() => useApp.setState({ renaming: info.id })}
    >
      <StatusDot status={info.status} attention={info.attention} />
      {renaming ? <RenameInput info={info} /> : <span className="tab-name">{info.name}</span>}
      {info.worktree && !renaming && <span className="tab-branch">⎇ {info.worktree.branch}</span>}
      <button
        className="tab-close"
        title="Close (Ctrl+Shift+W)"
        onClick={(e) => {
          e.stopPropagation();
          closeSession(info.id);
        }}
      >
        ×
      </button>
    </div>
  );
}

function RenameInput({ info }: { info: SessionInfo }) {
  const [value, setValue] = useState(info.name);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.select(), []);
  const done = (save: boolean) => {
    const name = value.trim();
    if (save && name && name !== info.name) {
      request({ method: "rename", params: { session: info.id, name } }).catch(() => {});
    }
    useApp.setState({ renaming: null });
  };
  return (
    <input
      ref={ref}
      className="tab-rename"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => done(true)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") done(true);
        if (e.key === "Escape") done(false);
      }}
    />
  );
}

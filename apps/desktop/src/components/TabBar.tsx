import { useEffect, useRef, useState } from "react";
import { closeTab } from "../actions";
import { request } from "../daemon";
import { leaves, type Tab as TabModel } from "../layout";
import type { SessionInfo, SessionStatus } from "../protocol";
import { activeTab, useApp } from "../store";
import { StatusDot } from "./StatusDot";

export function TabBar() {
  const tabs = useApp((s) => s.tabs);
  const current = useApp(activeTab);

  return (
    <div className="tabbar" role="tablist">
      {tabs.map((tab, i) => (
        <Tab key={tab.id} tab={tab} index={i} active={tab === current} />
      ))}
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

/** One dot for the whole tab: whatever needs the user most. */
function summary(infos: SessionInfo[], focus: SessionInfo): { status: SessionStatus; attention: boolean } {
  const waiting = infos.find((i) => i.status === "waiting");
  if (waiting) return { status: "waiting", attention: waiting.attention };
  if (infos.some((i) => i.attention)) return { status: infos.find((i) => i.attention)!.status, attention: true };
  if (infos.some((i) => i.status === "working")) return { status: "working", attention: false };
  return { status: focus.status, attention: false };
}

function Tab({ tab, index, active }: { tab: TabModel; index: number; active: boolean }) {
  const sessions = useApp((s) => s.sessions);
  const infos = leaves(tab.root).flatMap((id) => (sessions[id] ? [sessions[id]] : []));
  // Split tabs rename in the pane header instead.
  const renaming = useApp((s) => s.renaming === tab.focus) && infos.length === 1;
  const info = sessions[tab.focus] ?? infos[0];
  if (!info) return null;
  const dot = summary(infos, info);
  const classes = [
    "tab",
    active && "active",
    dot.attention && "attention",
    infos.every((i) => i.status === "exited") && "exited",
  ]
    .filter(Boolean)
    .join(" ");
  const hint = index < 9 ? ` (Alt+${index + 1})` : "";
  const title =
    infos.length > 1
      ? infos.map((i) => `${i.name} — ${i.status}${i.detail ? `: ${i.detail}` : ""}`).join("\n") + hint
      : `${info.name} — ${info.status}${info.detail ? `: ${info.detail}` : ""}${info.worktree ? `\nworktree: ${info.worktree.branch}` : ""}${hint}`;
  return (
    <div
      className={classes}
      role="tab"
      aria-selected={active}
      title={title}
      onMouseDown={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          closeTab(tab.id);
        }
      }}
      onClick={() => useApp.getState().activate(tab.focus)}
      onDoubleClick={() => useApp.setState({ renaming: info.id })}
    >
      <StatusDot status={dot.status} attention={dot.attention} />
      {renaming ? <RenameInput info={info} /> : <span className="tab-name">{info.name}</span>}
      {info.worktree && !renaming && <span className="tab-branch">⎇ {info.worktree.branch}</span>}
      {infos.length > 1 && (
        <span className="tab-panes" title={`${infos.length} panes`}>
          ⊞{infos.length}
        </span>
      )}
      <button
        className="tab-close"
        title={infos.length > 1 ? "Close all panes" : "Close (Ctrl+Shift+W)"}
        onClick={(e) => {
          e.stopPropagation();
          closeTab(tab.id);
        }}
      >
        ×
      </button>
    </div>
  );
}

export function RenameInput({ info, className = "tab-rename" }: { info: SessionInfo; className?: string }) {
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
      className={className}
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

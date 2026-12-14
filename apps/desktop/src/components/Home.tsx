import { useEffect, useState } from "react";
import { ArrowRight, FolderOpen, GitBranch, History, ListTree, Play, Plus, Square, X } from "lucide-react";
import { closeSession, launch, quickLaunch, resumeConversation, revealFolder } from "../actions";
import { listConversations, listWorktrees, recentDirs } from "../daemon";
import { ago, baseName, duration, tildePath, useNow } from "../format";
import { allSessions } from "../layout";
import { AGENT_LABEL, profileSpec, type Conversation, type RecentDir, type SessionInfo, type WorktreeInfo } from "../protocol";
import { needsYou, stateLine } from "../sessionText";
import { useApp } from "../store";
import { StatusDot, statusLabel } from "./StatusDot";
import { worktreeSummary } from "./Worktrees";

/** Overview: what needs you, every session, and ways to start. */
export function Home() {
  const sessions = useApp((s) => s.sessions);
  const tabs = useApp((s) => s.tabs);
  const profiles = useApp((s) => s.profiles);
  const epoch = useApp((s) => s.epoch);
  const connected = useApp((s) => s.connection === "connected");
  const now = useNow(1000);
  const [recent, setRecent] = useState<RecentDir[]>([]);
  const [convs, setConvs] = useState<Conversation[] | null>(null);
  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([]);
  const count = Object.keys(sessions).length;

  useEffect(() => {
    if (!connected) return;
    recentDirs().then(setRecent).catch(() => {});
    listConversations({ limit: 8 }).then(setConvs).catch(() => setConvs([]));
    listWorktrees().then(setWorktrees).catch(() => {});
  }, [connected, epoch, count]);

  const ordered = allSessions(tabs).flatMap((id) => (sessions[id] ? [sessions[id]] : []));
  const urgent = ordered
    .filter(needsYou)
    .sort((a, b) => Number(b.status === "waiting") - Number(a.status === "waiting"));
  const working = ordered.filter((s) => s.status === "working").length;
  const pendingWorktrees = worktrees.filter((w) => w.exists && w.sessions.length === 0 && (w.changes > 0 || w.ahead > 0));
  const otherConvs = (convs ?? []).filter((c) => !c.open_in).slice(0, 6);

  return (
    <div className="home">
      <div className="home-inner">
        <header className="home-header">
          <div>
            <h1>Home</h1>
            <p className="muted">
              {count === 0
                ? "No sessions running. Start an agent or pick up a conversation."
                : [
                    `${count} session${count === 1 ? "" : "s"}`,
                    working && `${working} working`,
                    urgent.length && `${urgent.length} need${urgent.length === 1 ? "s" : ""} you`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
            </p>
          </div>
          <div className="home-actions">
            <button className="primary" onClick={() => useApp.setState({ launcherOpen: true })}>
              <Plus size={15} /> New session
            </button>
            <button onClick={() => useApp.setState({ conversationsOpen: true })}>
              <History size={15} /> Open conversation
            </button>
          </div>
        </header>

        {urgent.length > 0 && (
          <section>
            <h2>Needs you</h2>
            <div className="card-grid">
              {urgent.map((info) => (
                <SessionCard key={info.id} info={info} now={now} />
              ))}
            </div>
          </section>
        )}

        {ordered.length > 0 && (
          <section>
            <h2>Sessions</h2>
            <div className="card-grid">
              {ordered
                .filter((s) => !needsYou(s))
                .map((info) => (
                  <SessionCard key={info.id} info={info} now={now} />
                ))}
            </div>
            {ordered.every(needsYou) && <p className="muted small">All of them are above.</p>}
          </section>
        )}

        {pendingWorktrees.length > 0 && (
          <section>
            <h2>Worktrees to review</h2>
            <div className="list">
              {pendingWorktrees.map((w) => (
                <div className="list-row" key={w.path}>
                  <GitBranch size={15} className="muted" />
                  <span className="list-main">
                    <span className="strong">{w.branch}</span>
                    <span className="muted small"> · {baseName(w.repo)} · {worktreeSummary(w)}</span>
                  </span>
                  <button onClick={() => useApp.setState({ worktreeQueue: [w.path] })}>Merge / delete…</button>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="home-columns">
          <section>
            <h2>Start in a recent folder</h2>
            {recent.length === 0 && <p className="muted small">Folders you start sessions in show up here.</p>}
            <div className="list">
              {recent.slice(0, 6).map((d) => (
                <div className="list-row" key={d.path}>
                  <FolderOpen size={15} className="muted" />
                  <span className="list-main" title={d.path}>
                    <span className="strong">{baseName(d.path)}</span>
                    <span className="muted small"> {tildePath(d.path)}</span>
                  </span>
                  <span className="chips">
                    {profiles.slice(0, 3).map((p) => (
                      <button
                        key={p.name}
                        className="chip"
                        title={`Start ${p.name} here`}
                        onClick={() => launch(profileSpec(p, d.path)).catch((e) => console.error(e))}
                      >
                        <Play size={11} /> {p.name}
                      </button>
                    ))}
                  </span>
                </div>
              ))}
            </div>
            {recent.length === 0 && profiles.length > 0 && (
              <div className="chips">
                {profiles.slice(0, 3).map((p) => (
                  <button key={p.name} className="chip" onClick={() => void quickLaunch(p)}>
                    <Play size={11} /> {p.name}
                  </button>
                ))}
              </div>
            )}
          </section>

          <section>
            <h2>
              Recent conversations
              <button className="link" onClick={() => useApp.setState({ conversationsOpen: true })}>
                All <ArrowRight size={12} />
              </button>
            </h2>
            {convs === null && <p className="muted small">Looking for conversations…</p>}
            {convs !== null && otherConvs.length === 0 && <p className="muted small">No other conversations found.</p>}
            <div className="list">
              {otherConvs.map((c) => (
                <button
                  className="list-row clickable"
                  key={`${c.agent}:${c.id}`}
                  title={`Resume in ${c.cwd}`}
                  onClick={() => resumeConversation(c).catch((e) => console.error(e))}
                >
                  <span className={`agent-badge ${c.agent}`}>{AGENT_LABEL[c.agent]}</span>
                  <span className="list-main">
                    <span className="strong">{c.title}</span>
                    <span className="muted small">
                      {" "}
                      {baseName(c.cwd)} · {ago(c.last_active_ms, now)}
                      {c.recently_active ? " · open elsewhere?" : ""}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>

        <p className="muted small home-tip">
          <kbd>Ctrl+Shift+P</kbd> commands · <kbd>Ctrl+Shift+H</kbd> home · <kbd>Ctrl+Shift+B</kbd> sidebar ·{" "}
          <kbd>F1</kbd> all shortcuts
        </p>
      </div>
    </div>
  );
}

function SessionCard({ info, now }: { info: SessionInfo; now: number }) {
  const project = info.project ?? info.cwd;
  const classes = ["session-card", info.status, needsYou(info) && "needs-you"].filter(Boolean).join(" ");
  return (
    <div className={classes} onClick={() => useApp.getState().activate(info.id)} role="button" tabIndex={0}>
      <div className="card-top">
        <StatusDot status={info.status} attention={info.attention} />
        <span className="card-name">{info.name}</span>
        <span className={`card-status ${info.status}${info.attention ? " attention" : ""}`}>{statusLabel(info.status)}</span>
      </div>
      <div className="card-meta muted small">
        <span title={project}>{baseName(project)}</span>
        {info.worktree && (
          <>
            {" · "}
            <span className="branch-chip">⎇ {info.worktree.branch}</span>
          </>
        )}
        {" · "}
        {AGENT_LABEL[info.agent]} · up {duration(now - info.created_at_ms)}
      </div>
      <div className={`card-state${info.status === "waiting" ? " waiting" : ""}`}>{stateLine(info, now)}</div>
      {info.last_prompt && (
        <div className="card-prompt" title={info.last_prompt}>
          “{info.last_prompt}”
        </div>
      )}
      <div className="card-actions" onClick={(e) => e.stopPropagation()}>
        <button className="chip" onClick={() => useApp.getState().activate(info.id)}>
          Open
        </button>
        <button className="chip" onClick={() => useApp.setState({ historyFor: info.id })}>
          <ListTree size={11} /> Activity
        </button>
        <button className="chip" onClick={() => revealFolder(info.cwd)} title={`Open ${info.cwd} in the file manager`}>
          <FolderOpen size={11} /> Folder
        </button>
        <button className="chip" onClick={() => closeSession(info.id)} title={info.status === "exited" ? "Close" : "Stop"}>
          {info.status === "exited" ? <X size={11} /> : <Square size={10} />} {info.status === "exited" ? "Close" : "Stop"}
        </button>
      </div>
    </div>
  );
}

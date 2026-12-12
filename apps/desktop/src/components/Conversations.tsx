import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Folder } from "lucide-react";
import { resumeConversation } from "../actions";
import { listConversations } from "../daemon";
import { ago, baseName, tildePath } from "../format";
import { AGENT_LABEL, type AgentKind, type Conversation } from "../protocol";
import { useApp } from "../store";
import { Modal } from "./Modal";

interface FolderGroup {
  cwd: string;
  /** Most recent first. */
  conversations: Conversation[];
}

/**
 * Conversations by folder. The folder of the session in view comes first, then
 * folders by their most recent conversation.
 */
function groupByFolder(list: Conversation[], current: string | null): FolderGroup[] {
  const groups = new Map<string, FolderGroup>();
  for (const c of list) {
    if (!groups.has(c.cwd)) groups.set(c.cwd, { cwd: c.cwd, conversations: [] });
    groups.get(c.cwd)!.conversations.push(c);
  }
  const latest = (g: FolderGroup) => Math.max(...g.conversations.map((c) => c.last_active_ms));
  for (const g of groups.values()) g.conversations.sort((a, b) => b.last_active_ms - a.last_active_ms);
  return [...groups.values()].sort((a, b) => {
    const pinned = Number(b.cwd === current) - Number(a.cwd === current);
    return pinned || latest(b) - latest(a);
  });
}

/** Pick a conversation from this computer (claude or agy) and resume it in a tab. */
export function Conversations() {
  const currentCwd = useApp((s) => (s.active ? (s.sessions[s.active]?.spec.cwd ?? null) : null));
  const [all, setAll] = useState<Conversation[] | null>(null);
  const [query, setQuery] = useState("");
  const [agent, setAgent] = useState<AgentKind | "all">("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [warn, setWarn] = useState<Conversation | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const close = () => useApp.setState({ conversationsOpen: false });

  useEffect(() => {
    input.current?.focus();
    listConversations({ limit: 300 })
      .then(setAll)
      .catch((e) => setError(String(e)));
  }, []);

  const searching = query.trim() !== "";
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matching = (all ?? []).filter(
      (c) =>
        (agent === "all" || c.agent === agent) &&
        (!q || c.title.toLowerCase().includes(q) || c.cwd.toLowerCase().includes(q) || c.id.startsWith(q)),
    );
    return groupByFolder(matching, currentCwd);
  }, [all, query, agent, currentCwd]);

  const isOpen = (g: FolderGroup) => searching || !collapsed.has(g.cwd);
  // Keyboard order: the conversations of expanded folders, top to bottom.
  const flat = useMemo(() => groups.flatMap((g) => (isOpen(g) ? g.conversations : [])), [groups, collapsed, searching]);
  const total = groups.reduce((n, g) => n + g.conversations.length, 0);

  useEffect(() => setSelected(0), [query, agent]);
  useEffect(() => {
    list.current?.querySelector("li.selected")?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const toggle = (cwd: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(cwd)) next.delete(cwd);
      else next.add(cwd);
      return next;
    });

  const open = async (c: Conversation) => {
    if (c.recently_active && !c.open_in && warn !== c) {
      setWarn(c); // ask once
      return;
    }
    setError(null);
    try {
      await resumeConversation(c);
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelected((i) => Math.min(i + 1, flat.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && flat[selected]) {
      e.preventDefault();
      void open(flat[selected]);
    }
  };

  return (
    <Modal title="Open an existing conversation" onClose={close} wide>
      <div className="conv-filters" onKeyDown={onKeyDown}>
        <input
          ref={input}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by title, folder or id"
          spellCheck={false}
        />
        <div className="segmented">
          {(["all", "claude", "agy"] as const).map((a) => (
            <button key={a} className={agent === a ? "selected" : ""} onClick={() => setAgent(a)}>
              {a === "all" ? "All" : AGENT_LABEL[a]}
            </button>
          ))}
        </div>
      </div>
      <p className="muted small">
        Conversations started on this computer, in AgentsHub or in any terminal, by folder. Opening one resumes it in a
        new tab with its full history (<code>claude --resume</code>, <code>agy --conversation</code>).
        {all !== null && total > 0 && ` ${total} in ${groups.length} folder${groups.length === 1 ? "" : "s"}.`}
      </p>
      {all === null && !error && <p className="muted">Looking for conversations…</p>}
      {all !== null && total === 0 && <p className="muted">No conversation matches.</p>}
      <ul className="conv-list" ref={list} onKeyDown={onKeyDown}>
        {groups.map((g) => {
          const expanded = isOpen(g);
          return (
            <li key={g.cwd} className="conv-group">
              <button className="conv-folder" onClick={() => toggle(g.cwd)} title={g.cwd} disabled={searching}>
                {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <Folder size={14} />
                <span className="conv-folder-name">{baseName(g.cwd)}</span>
                <span className="conv-path muted small">{tildePath(g.cwd)}</span>
                {g.cwd === currentCwd && <span className="tag ok">current</span>}
                <span className="conv-folder-count muted small">
                  {g.conversations.length} · {ago(g.conversations[0].last_active_ms)}
                </span>
              </button>
              {expanded && (
                <ul>
                  {g.conversations.map((c) => {
                    const i = flat.indexOf(c);
                    return (
                      <li
                        key={`${c.agent}:${c.id}`}
                        className={`conv-item${i === selected ? " selected" : ""}`}
                        onMouseEnter={() => setSelected(i)}
                        onClick={() => void open(c)}
                      >
                        <span className={`agent-badge ${c.agent}`}>{AGENT_LABEL[c.agent]}</span>
                        <span className="conv-main">
                          <span className="conv-title">{c.title}</span>
                          {c.branch && <span className="muted small">⎇ {c.branch}</span>}
                        </span>
                        <span className="conv-side small">
                          {c.open_in ? (
                            <span className="tag ok">open in a tab</span>
                          ) : c.recently_active ? (
                            <span className="tag warn" title="Written to in the last two minutes">
                              open elsewhere?
                            </span>
                          ) : null}
                          <span className="muted">{ago(c.last_active_ms)}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {warn && (
        <div className="form-error">
          “{warn.title}” was active less than two minutes ago: it is probably still open in another terminal.
          Resuming it here too gives two diverging copies. Open it again to continue anyway.
        </div>
      )}
      {error && <div className="form-error">{error}</div>}
      <div className="modal-actions">
        <span className="muted small modal-hint">↑↓ to choose · Enter to open · click a folder to fold it</span>
        <button onClick={close}>Close</button>
      </div>
    </Modal>
  );
}

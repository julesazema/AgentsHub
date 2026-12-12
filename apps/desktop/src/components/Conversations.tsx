import { useEffect, useMemo, useRef, useState } from "react";
import { resumeConversation } from "../actions";
import { listConversations } from "../daemon";
import { ago, baseName, tildePath } from "../format";
import { AGENT_LABEL, type AgentKind, type Conversation } from "../protocol";
import { useApp } from "../store";
import { Modal } from "./Modal";

/** Pick a conversation from this computer (claude or agy) and resume it in a tab. */
export function Conversations() {
  const [all, setAll] = useState<Conversation[] | null>(null);
  const [query, setQuery] = useState("");
  const [agent, setAgent] = useState<AgentKind | "all">("all");
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [warn, setWarn] = useState<Conversation | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const close = () => useApp.setState({ conversationsOpen: false });

  useEffect(() => {
    input.current?.focus();
    listConversations({ limit: 300 })
      .then(setAll)
      .catch((e) => setError(String(e)));
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (all ?? []).filter(
      (c) =>
        (agent === "all" || c.agent === agent) &&
        (!q || c.title.toLowerCase().includes(q) || c.cwd.toLowerCase().includes(q) || c.id.startsWith(q)),
    );
  }, [all, query, agent]);

  useEffect(() => setSelected(0), [query, agent]);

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
      setSelected((i) => Math.min(i + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && shown[selected]) {
      e.preventDefault();
      void open(shown[selected]);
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
        Conversations started on this computer, in AgentsHub or in any terminal. Opening one resumes it in a new tab
        with its full history (<code>claude --resume</code>, <code>agy --conversation</code>).
      </p>
      {all === null && !error && <p className="muted">Looking for conversations…</p>}
      {all !== null && shown.length === 0 && <p className="muted">No conversation matches.</p>}
      <ul className="conv-list" onKeyDown={onKeyDown}>
        {shown.map((c, i) => (
          <li
            key={`${c.agent}:${c.id}`}
            className={i === selected ? "selected" : ""}
            onMouseEnter={() => setSelected(i)}
            onClick={() => void open(c)}
          >
            <span className={`agent-badge ${c.agent}`}>{AGENT_LABEL[c.agent]}</span>
            <span className="conv-main">
              <span className="conv-title">{c.title}</span>
              <span className="muted small" title={c.cwd}>
                {baseName(c.cwd)} <span className="conv-path">{tildePath(c.cwd)}</span>
                {c.branch ? ` · ⎇ ${c.branch}` : ""}
              </span>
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
        ))}
      </ul>
      {warn && (
        <div className="form-error">
          “{warn.title}” was active less than two minutes ago: it is probably still open in another terminal.
          Resuming it here too gives two diverging copies. Open it again to continue anyway.
        </div>
      )}
      {error && <div className="form-error">{error}</div>}
      <div className="modal-actions">
        <span className="muted small modal-hint">↑↓ to choose · Enter to open</span>
        <button onClick={close}>Close</button>
      </div>
    </Modal>
  );
}

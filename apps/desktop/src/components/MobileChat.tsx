// A claude session as a conversation, on the phone: what you asked, what claude
// answered, and the tools it used (opened with a tap). Read from claude's
// transcript; the input bar below still types into the session.

import { ArrowDown, Check, ChevronDown, ChevronRight, Image as ImageIcon, LoaderCircle, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { transcript } from "../daemon";
import type { ChatItem, SessionId } from "../protocol";
import { useApp } from "../store";
import { Markdown } from "./Markdown";
import { DiffLines } from "./MobileFiles";

type Tool = Extract<ChatItem, { kind: "tool" }>;
type Result = Extract<ChatItem, { kind: "tool_result" }>;

/** What the view shows: tools run in a row are grouped. */
type Row = { kind: "item"; item: ChatItem } | { kind: "tools"; id: string; tools: Tool[] };

/** Consecutive tools of the same turn, shown as one row past this many. */
const GROUP_FROM = 3;

function rows(items: ChatItem[]): Row[] {
  const out: Row[] = [];
  let run: Tool[] = [];
  const flush = () => {
    if (run.length >= GROUP_FROM) out.push({ kind: "tools", id: run[0].id, tools: run });
    else for (const t of run) out.push({ kind: "item", item: t });
    run = [];
  };
  for (const item of items) {
    if (item.kind === "tool_result") continue;
    if (item.kind === "tool") {
      run.push(item);
      continue;
    }
    flush();
    out.push({ kind: "item", item });
  }
  flush();
  return out;
}

/** Follows the conversation: all of it on open, then what claude adds. */
function useTranscript(id: SessionId) {
  const status = useApp((s) => s.sessions[id]?.status);
  const conversationId = useApp((s) => s.sessions[id]?.agent_session_id ?? null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [earlier, setEarlier] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cursor = useRef<{ conversation: string | null; next: number | null }>({ conversation: null, next: null });

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const c = cursor.current;
        const chunk = await transcript(id, c.conversation === conversationId ? c.next : null);
        if (stopped) return;
        const fresh = chunk.reset || chunk.conversation !== c.conversation;
        cursor.current = { conversation: chunk.conversation, next: chunk.next };
        if (fresh) {
          setItems(chunk.items);
          setEarlier(chunk.earlier);
        } else if (chunk.items.length > 0) {
          setItems((old) => {
            const seen = new Set(old.map((i) => i.id));
            return [...old, ...chunk.items.filter((i) => !seen.has(i.id))];
          });
        }
        setError(null);
        setLoaded(true);
      } catch (e) {
        if (!stopped) setError(String(e).replace(/^Error: /, ""));
      } finally {
        busy = false;
      }
    };
    const busyNow = status === "working" || status === "starting" || status === "waiting";
    const loop = () => {
      void poll().finally(() => {
        if (!stopped && document.visibilityState === "visible") timer = window.setTimeout(loop, busyNow ? 1200 : 4000);
      });
    };
    loop();
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        window.clearTimeout(timer);
        loop();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // A status change polls at once (a turn ended, the agent asks something).
  }, [id, status, conversationId]);

  return { items, earlier, loaded, error };
}

export function MobileChat({ id }: { id: SessionId }) {
  const info = useApp((s) => s.sessions[id]);
  const { items, earlier, loaded, error } = useTranscript(id);
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [showDown, setShowDown] = useState(false);

  const results = useMemo(() => {
    const map = new Map<string, Result>();
    for (const i of items) if (i.kind === "tool_result") map.set(i.tool_id, i);
    return map;
  }, [items]);
  const list = useMemo(() => rows(items), [items]);

  // Stay at the bottom while it is followed; leave it where it is when read higher up.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [list, info?.status]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    setShowDown(!atBottom.current);
  };

  const working = info?.status === "working" || info?.status === "starting";

  return (
    <div className="m-chat-wrap">
      <div className="m-chat" ref={scroller} onScroll={onScroll}>
        {earlier && <p className="m-chat-notice">Earlier messages are not shown here.</p>}
        {!loaded && !error && <p className="m-empty">Reading the conversation…</p>}
        {error && <p className="m-empty">{error}</p>}
        {loaded && items.length === 0 && !error && (
          <p className="m-empty">No messages yet. Write to Claude below.</p>
        )}
        {list.map((row) =>
          row.kind === "tools" ? (
            <ToolGroup key={row.id} tools={row.tools} results={results} />
          ) : (
            <Entry key={row.item.id} item={row.item} results={results} />
          ),
        )}
        {working && (
          <div className="m-chat-working">
            <LoaderCircle size={14} className="spin" /> {info?.activity ?? "Working…"}
          </div>
        )}
      </div>
      {showDown && (
        <button
          className="m-to-bottom"
          aria-label="Latest messages"
          onClick={() => {
            const el = scroller.current;
            if (el) el.scrollTop = el.scrollHeight;
          }}
        >
          <ArrowDown size={18} />
        </button>
      )}
    </div>
  );
}

function Entry({ item, results }: { item: ChatItem; results: Map<string, Result> }) {
  switch (item.kind) {
    case "user":
      return (
        <div className="m-msg user">
          {item.images > 0 && (
            <span className="m-msg-images">
              <ImageIcon size={13} /> {item.images === 1 ? "1 picture" : `${item.images} pictures`}
            </span>
          )}
          {item.text && <div className="m-msg-text">{item.text.replace(/^(\[Image #\d+\]\s*)+/, "")}</div>}
        </div>
      );
    case "assistant":
      return (
        <div className="m-msg assistant">
          <Markdown text={item.text} />
        </div>
      );
    case "tool":
      return <ToolRow tool={item} result={results.get(item.tool_id)} />;
    case "notice":
      return <p className="m-chat-notice">{item.text}</p>;
    default:
      return null;
  }
}

function ToolState({ result }: { result?: Result }) {
  if (!result) return <LoaderCircle size={13} className="spin muted" />;
  return result.error ? <X size={13} className="m-tool-err" /> : <Check size={13} className="m-tool-ok" />;
}

function ToolRow({ tool, result }: { tool: Tool; result?: Result }) {
  const [open, setOpen] = useState(false);
  const hasMore = Boolean(tool.detail || result?.text);
  return (
    <div className={`m-tool${open ? " open" : ""}`}>
      <button className="m-tool-head" onClick={() => hasMore && setOpen(!open)} disabled={!hasMore}>
        <ToolState result={result} />
        <span className="m-tool-summary">{tool.summary}</span>
        {hasMore && (open ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}
      </button>
      {open && (
        <div className="m-tool-body">
          {tool.detail &&
            (tool.diff ? (
              <DiffLines text={tool.detail.replace(/^([-+]) /gm, "$1")} />
            ) : (
              <pre className="m-tool-detail">{tool.detail}</pre>
            ))}
          {result?.text && <pre className={`m-tool-result${result.error ? " error" : ""}`}>{result.text}</pre>}
        </div>
      )}
    </div>
  );
}

function ToolGroup({ tools, results }: { tools: Tool[]; results: Map<string, Result> }) {
  const [open, setOpen] = useState(false);
  const last = tools[tools.length - 1];
  const failed = tools.filter((t) => results.get(t.tool_id)?.error).length;
  if (open) {
    return (
      <div className="m-tool-group open">
        <button className="m-tool-group-head" onClick={() => setOpen(false)}>
          <ChevronDown size={14} /> {tools.length} steps
        </button>
        {tools.map((t) => (
          <ToolRow key={t.id} tool={t} result={results.get(t.tool_id)} />
        ))}
      </div>
    );
  }
  return (
    <div className="m-tool-group">
      <button className="m-tool-head" onClick={() => setOpen(true)}>
        <ToolState result={results.get(last.tool_id)} />
        <span className="m-tool-summary">
          <span className="m-tool-count">{tools.length} steps</span>
          {failed > 0 && <span className="m-tool-err"> · {failed} failed</span>} · {last.summary}
        </span>
        <ChevronRight size={14} />
      </button>
    </div>
  );
}

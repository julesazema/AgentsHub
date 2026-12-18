// What can be done on an issue or a pull request from its page (GitHubView.tsx), as the
// user signed in to gh: comment, answer a thread and mark it resolved, review, merge.

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Check, GitMerge, LoaderCircle, RotateCcw } from "lucide-react";
import { showToast } from "../actions";
import { mergeBlock, mergeWarnings, MERGE_METHOD } from "../githubMerge";
import type { GhAction, GhMergeMethod, GhPullDetail, GhReviewThread, SessionInfo } from "../protocol";

/** Does something on the item shown, then reads it again (none: nothing can be done here). */
export const Act = createContext<((action: GhAction) => Promise<void>) | null>(null);

// ---- drafts ---------------------------------------------------------------

/** Texts being written, kept while the item is out of view and shared by the places that show them. */
const drafts = new Map<string, string>();
const listeners = new Set<() => void>();

function useDraft(key: string): [string, (text: string) => void] {
  const text = useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
    () => drafts.get(key) ?? "",
  );
  const set = (next: string) => {
    if (next) drafts.set(key, next);
    else drafts.delete(key);
    listeners.forEach((l) => l());
  };
  return [text, set];
}

/** One action at a time, named, and why the last one failed. */
function useDoing() {
  const act = useContext(Act);
  const [doing, setDoing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (name: string, action: GhAction, done?: () => void) => {
    if (!act || doing) return;
    setDoing(name);
    setError(null);
    act(action)
      .then(done)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setDoing(null));
  };
  return { can: act !== null, doing, error, run };
}

function Busy({ on, icon }: { on: boolean; icon?: ReactNode }) {
  return on ? <LoaderCircle size={13} className="spin" /> : icon;
}

function Field({
  text,
  onText,
  placeholder,
  disabled,
  onSend,
  onEscape,
  focus = false,
}: {
  text: string;
  onText: (text: string) => void;
  placeholder: string;
  disabled: boolean;
  onSend: () => void;
  onEscape?: () => void;
  focus?: boolean;
}) {
  return (
    <textarea
      className="gh-field"
      value={text}
      placeholder={placeholder}
      aria-label={placeholder}
      disabled={disabled}
      autoFocus={focus}
      rows={Math.min(14, Math.max(3, text.split("\n").length + 1))}
      onChange={(e) => onText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          if (text.trim()) onSend();
        } else if (e.key === "Escape") onEscape?.();
      }}
    />
  );
}

// ---- a thread ---------------------------------------------------------------

/** Under a thread of comments on the code: an answer, and whether it is settled. */
export function ThreadActions({ thread }: { thread: GhReviewThread }) {
  const id = thread.id ?? "";
  const [text, setText] = useDraft(`thread|${id}`);
  const [writing, setWriting] = useState(false);
  const { can, doing, error, run } = useDoing();
  if (!can || !id || (!thread.can_reply && !thread.can_resolve)) return null;
  const open = writing || text !== "";
  const reply = () =>
    run("reply", { do: "reply", thread: id, body: text }, () => {
      setText("");
      setWriting(false);
    });
  return (
    <div className="gh-thread-foot">
      {open && (
        <Field
          text={text}
          onText={setText}
          placeholder="Reply"
          disabled={doing !== null}
          onSend={reply}
          onEscape={() => !text && setWriting(false)}
          focus={writing}
        />
      )}
      {error && <div className="gh-act-error">{error}</div>}
      <div className="gh-act-row">
        {thread.can_reply && !open && (
          <button className="small-button" onClick={() => setWriting(true)} disabled={doing !== null}>
            Reply
          </button>
        )}
        {open && (
          <>
            <button className="small-button primary" onClick={reply} disabled={doing !== null || !text.trim()} title="Ctrl+Enter">
              <Busy on={doing === "reply"} />
              Send the reply
            </button>
            <button
              className="small-button"
              onClick={() => {
                setText("");
                setWriting(false);
              }}
              disabled={doing !== null}
            >
              Cancel
            </button>
          </>
        )}
        {thread.can_resolve && (
          <button
            className="small-button gh-act-end"
            onClick={() => run("resolve", { do: "resolve", thread: id, resolved: !thread.resolved })}
            disabled={doing !== null}
          >
            <Busy on={doing === "resolve"} icon={thread.resolved ? <RotateCcw size={13} /> : <Check size={13} />} />
            {thread.resolved ? "Open again" : "Resolve"}
          </button>
        )}
      </div>
    </div>
  );
}

// ---- a comment, a review ----------------------------------------------------

/** At the end of the conversation: a comment, or the verdict of a review. */
export function Composer({ draft, review }: { draft: string; review: boolean }) {
  const [text, setText] = useDraft(draft);
  const { can, doing, error, run } = useDoing();
  if (!can) return null;
  const send = (name: string, action: GhAction, said: string) =>
    run(name, action, () => {
      setText("");
      showToast(said);
    });
  const comment = () => send("comment", { do: "comment", body: text }, "Comment sent");
  const empty = !text.trim();
  return (
    <section className="gh-composer" aria-label="Write a comment">
      <Field
        text={text}
        onText={setText}
        placeholder={review ? "Comment or review" : "Comment"}
        disabled={doing !== null}
        onSend={comment}
      />
      {error && <div className="gh-act-error">{error}</div>}
      <div className="gh-act-row">
        <button className="small-button primary" onClick={comment} disabled={doing !== null || empty} title="Ctrl+Enter">
          <Busy on={doing === "comment"} />
          Comment
        </button>
        {review && (
          <span className="gh-act-row gh-act-end">
            <button
              className="small-button"
              onClick={() => send("changes", { do: "review", verdict: "request_changes", body: text }, "Changes requested")}
              disabled={doing !== null || empty}
              title={empty ? "Say what to change first" : undefined}
            >
              <Busy on={doing === "changes"} />
              Request changes
            </button>
            <button
              className="small-button gh-approve"
              onClick={() => send("approve", { do: "review", verdict: "approve", body: text }, "Approved")}
              disabled={doing !== null}
            >
              <Busy on={doing === "approve"} icon={<Check size={13} />} />
              Approve
            </button>
          </span>
        )}
      </div>
    </section>
  );
}

// ---- the merge ----------------------------------------------------------------

/** Merges the pull request, in two steps: the second says what will happen. */
export function MergeBox({ pull, session }: { pull: GhPullDetail; session?: SessionInfo }) {
  const { can, doing, error, run } = useDoing();
  const [method, setMethod] = useState<GhMergeMethod | null>(null);
  const [asking, setAsking] = useState(false);
  // The branch moved while asking: what was agreed to is no longer what it holds.
  useEffect(() => setAsking(false), [pull.head]);
  if (!can || !pull.merge || !pull.merge.methods.length || pull.state !== "OPEN") return null;
  const { methods, deletes_branch } = pull.merge;
  const chosen = method && methods.includes(method) ? method : methods[0];
  const block = mergeBlock(pull);
  const warnings = mergeWarnings(pull, session);
  const merge = () =>
    run("merge", { do: "merge", method: chosen, head: pull.head ?? "" }, () => showToast(`#${pull.number} merged into ${pull.base}`));
  return (
    <section className="gh-merge" aria-label="Merge">
      {asking && !block ? (
        <>
          <strong>
            Merge #{pull.number} into {pull.base}?
          </strong>
          <span className="gh-muted">
            {MERGE_METHOD[chosen].says(pull.commits, pull.base)}
            {deletes_branch && ` GitHub then deletes ${pull.branch}.`}
          </span>
          {warnings.length > 0 && (
            <ul>
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {error && <div className="gh-act-error">{error}</div>}
          <div className="gh-act-row">
            {/* Cancel where "Merge…" was: a double click there merges nothing. */}
            <button onClick={() => setAsking(false)} disabled={doing !== null}>
              Cancel
            </button>
            <button className="primary" onClick={merge} disabled={doing !== null}>
              <Busy on={doing === "merge"} icon={<GitMerge size={14} />} />
              {warnings.length > 0 ? "Merge anyway" : "Merge"}
            </button>
          </div>
        </>
      ) : (
        <div className="gh-act-row">
          <button className={block ? undefined : "primary"} onClick={() => setAsking(true)} disabled={block !== null}>
            <GitMerge size={14} />
            Merge…
          </button>
          {methods.length > 1 && !block && (
            <select value={chosen} onChange={(e) => setMethod(e.target.value as GhMergeMethod)} aria-label="How to merge">
              {methods.map((m) => (
                <option key={m} value={m}>
                  {MERGE_METHOD[m].name}
                </option>
              ))}
            </select>
          )}
          {block && <span className="gh-muted">{block}</span>}
        </div>
      )}
    </section>
  );
}

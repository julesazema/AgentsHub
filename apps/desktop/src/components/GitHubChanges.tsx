// What a pull request changes, file by file, with the comments on their lines (GitHubView.tsx).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, MessageSquare } from "lucide-react";
import { githubDiff } from "../daemon";
import { baseName } from "../format";
import { foldedAtFirst, noPatch, parsePatch, placeThreads, type DiffRow } from "../githubDiff";
import type { GhFile, GhPullDetail, GhReviewThread } from "../protocol";

type Read = { files: GhFile[]; more: boolean; head?: string };

/** Changes by pull request, once read. */
const cache = new Map<string, Read>();

const BADGE: Record<string, { letter: string; word: string }> = {
  added: { letter: "A", word: "Added" },
  removed: { letter: "D", word: "Removed" },
  renamed: { letter: "R", word: "Renamed" },
  copied: { letter: "C", word: "Copied" },
};
const badge = (f: GhFile) => BADGE[f.status] ?? { letter: "M", word: "Modified" };

/** A place in the changes to show: a file, and the thread to find there. */
export interface ChangeTarget {
  path: string;
  thread?: GhReviewThread;
}

export function Changes({
  project,
  pull,
  hidden,
  target,
  onReached,
  onBrowse,
  renderThread,
}: {
  project: string;
  pull: GhPullDetail;
  /** Kept, out of view (the conversation shows). */
  hidden: boolean;
  /** Where to go once the changes are read. */
  target: ChangeTarget | null;
  onReached: () => void;
  onBrowse: () => void;
  renderThread: (thread: GhReviewThread, key: number) => ReactNode;
}) {
  const key = `${project}|${pull.number}`;
  const [read, setRead] = useState<Read | undefined>(() => cache.get(key));
  const [error, setError] = useState<string | null>(null);
  // Files folded or opened by hand; the others as they start.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const sections = useRef(new Map<string, HTMLElement>());

  // Read again when the branch moves.
  useEffect(() => {
    const kept = cache.get(key);
    if (kept && kept.head && kept.head === pull.head) return;
    let stopped = false;
    githubDiff(project, pull.number)
      .then((r) => {
        const next = { ...r, head: pull.head };
        cache.set(key, next);
        if (stopped) return;
        setRead(next);
        setError(null);
      })
      .catch((e) => !stopped && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      stopped = true;
    };
  }, [key, project, pull.number, pull.head]);

  const files = read?.files;
  const folded = useMemo(() => new Set(foldedAtFirst(files ?? [])), [files]);
  const isOpen = (path: string) => toggled[path] ?? !folded.has(path);
  const threads = useMemo(() => {
    const by = new Map<string, GhReviewThread[]>();
    for (const t of pull.threads) by.set(t.path, [...(by.get(t.path) ?? []), t]);
    return by;
  }, [pull.threads]);

  const show = useCallback((path: string) => {
    setToggled((t) => ({ ...t, [path]: true }));
    sections.current.get(path)?.scrollIntoView({ block: "start" });
  }, []);

  // Asked to go to a file (and a comment in it): opened first, then in view.
  useLayoutEffect(() => {
    if (!target || !files) return;
    const section = sections.current.get(target.path);
    if (section && !isOpen(target.path)) {
      setToggled((t) => ({ ...t, [target.path]: true }));
      return;
    }
    const index = target.thread ? (threads.get(target.path) ?? []).indexOf(target.thread) : -1;
    const comment = section?.querySelector(`[data-thread="${index}"]`);
    if (comment) comment.scrollIntoView({ block: "center" });
    else section?.scrollIntoView({ block: "start" });
    onReached();
  });

  if (!files) {
    if (hidden) return null;
    if (error) return <div className="gh-error">{error}</div>;
    return (
      <div className="gh-comment gh-skeleton-lines" aria-label="Reading the changes">
        {["40%", "95%", "85%", "60%"].map((width) => (
          <span key={width} className="gh-bone" style={{ width, height: 12 }} />
        ))}
      </div>
    );
  }
  const allFolded = files.every((f) => !isOpen(f.path));
  return (
    <div className="gh-changes" hidden={hidden}>
      <nav className="gh-changes-files" aria-label="Files changed">
        {files.map((f) => {
          const open = (threads.get(f.path) ?? []).filter((t) => !t.resolved).length;
          const dir = f.path.slice(0, -baseName(f.path).length);
          return (
            <button key={f.path} title={f.from ? `${f.from} → ${f.path}` : f.path} onClick={() => show(f.path)}>
              <span className={`gh-file-badge ${f.status}`} title={badge(f).word}>
                {badge(f).letter}
              </span>
              <span className="gh-file-name">
                <span>{baseName(f.path)}</span>
                {dir && <span className="gh-muted">{dir}</span>}
              </span>
              {open > 0 && (
                <span className="gh-comments" title={`${open} open comment${open > 1 ? "s" : ""}`}>
                  <MessageSquare size={12} />
                  {open}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      <div className="gh-changes-list">
        {error && <div className="gh-error">{error}</div>}
        <div className="gh-changes-tools">
          <span className="gh-muted">
            {pull.changed_files} file{pull.changed_files === 1 ? "" : "s"} · <span className="gh-add">+{pull.additions}</span>{" "}
            <span className="gh-del">−{pull.deletions}</span>
          </span>
          {files.length > 1 && (
            <button className="small-button" onClick={() => setToggled(Object.fromEntries(files.map((f) => [f.path, allFolded])))}>
              {allFolded ? "Unfold all" : "Fold all"}
            </button>
          )}
        </div>
        {files.map((f) => (
          <FileChanges
            key={f.path}
            file={f}
            open={isOpen(f.path)}
            threads={threads.get(f.path) ?? NONE}
            onToggle={(open) => setToggled((t) => ({ ...t, [f.path]: open }))}
            sectionRef={(el) => {
              if (el) sections.current.set(f.path, el);
              else sections.current.delete(f.path);
            }}
            renderThread={renderThread}
          />
        ))}
        {read.more && (
          <button className="gh-more" onClick={onBrowse}>
            The first {files.length} files only: the others on GitHub
          </button>
        )}
      </div>
    </div>
  );
}

const NONE: GhReviewThread[] = [];

function FileChanges({
  file,
  open,
  threads,
  onToggle,
  sectionRef,
  renderThread,
}: {
  file: GhFile;
  open: boolean;
  threads: GhReviewThread[];
  onToggle: (open: boolean) => void;
  sectionRef: (el: HTMLElement | null) => void;
  renderThread: (thread: GhReviewThread, key: number) => ReactNode;
}) {
  const section = useRef<HTMLElement | null>(null);
  const hunks = useMemo(() => (open && file.patch ? parsePatch(file.patch) : []), [open, file.patch]);
  const { byRow, loose } = useMemo(() => placeThreads(hunks, threads), [hunks, threads]);
  const Chevron = open ? ChevronDown : ChevronRight;
  const toggle = () => {
    // Folded from the middle of a long file: its head stays in view, not what comes after.
    const el = section.current;
    const stuck = el && el.firstElementChild!.getBoundingClientRect().top > el.getBoundingClientRect().top + 2;
    onToggle(!open);
    if (open && stuck) requestAnimationFrame(() => el.scrollIntoView({ block: "start" }));
  };
  const shown = (t: GhReviewThread) => (
    <div key={threads.indexOf(t)} className="gh-diff-thread" data-thread={threads.indexOf(t)}>
      {t.resolved ? (
        <details>
          <summary>Resolved conversation</summary>
          {renderThread(t, 0)}
        </details>
      ) : (
        renderThread(t, 0)
      )}
    </div>
  );
  return (
    <section
      className={`gh-file${open ? " open" : ""}`}
      aria-label={file.path}
      ref={(el) => {
        section.current = el;
        sectionRef(el);
      }}
    >
      <header>
        <button className="gh-file-head" aria-expanded={open} onClick={toggle}>
          <Chevron size={15} className="gh-muted" />
          <code>
            {file.from && file.from !== file.path && <span className="gh-muted">{file.from} → </span>}
            {file.path}
          </code>
          {file.status !== "modified" && file.status !== "changed" && (
            <span className={`gh-file-badge word ${file.status}`}>{badge(file).word}</span>
          )}
          <span className="gh-file-size">
            {file.additions > 0 && <span className="gh-add">+{file.additions}</span>}
            {file.deletions > 0 && <span className="gh-del">−{file.deletions}</span>}
          </span>
        </button>
      </header>
      {open && (
        <div className="gh-diff">
          {file.patch === null && <p className="gh-muted">{noPatch(file)}</p>}
          {hunks.map((h, i) => (
            <div key={i} className="gh-hunk">
              <div className="gh-hunk-head">
                Line {h.line}
                {h.context && <span> · {h.context}</span>}
              </div>
              {h.rows.map((row, j) => {
                const on = byRow.get(row);
                return on ? [<Row key={j} row={row} />, <div key={`t${j}`}>{on.map(shown)}</div>] : <Row key={j} row={row} />;
              })}
            </div>
          ))}
          {loose.length > 0 && (
            <div className="gh-diff-loose">
              <div className="gh-hunk-head">Comments on lines that have changed since, or are not shown here</div>
              {loose.map(shown)}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Row({ row }: { row: DiffRow }) {
  return (
    <div className={`gh-diff-row ${row.kind}`}>
      <span className="gh-diff-num">{row.old}</span>
      <span className="gh-diff-num">{row.new}</span>
      <span className="gh-diff-text">
        {row.mark ? (
          <>
            {row.text.slice(0, row.mark[0])}
            <mark>{row.text.slice(...row.mark)}</mark>
            {row.text.slice(row.mark[1])}
          </>
        ) : (
          row.text || " "
        )}
      </span>
    </div>
  );
}

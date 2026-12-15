// A session's files on the phone: the changes (the agent's first), the folder,
// and one file at a time, as its diff or its text. Read-only.

import { AtSign, ChevronLeft, ChevronRight, CornerLeftUp, File, Folder, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { gitChanges, gitDiff, listDir, readFile } from "../daemon";
import { baseName } from "../format";
import type { DirEntry, SessionInfo } from "../protocol";
import { mentionFor, relativeTo } from "../terminals";
import { badge } from "./FilesPanel";

function errorText(e: unknown): string {
  return String(e).replace(/^Error: /, "");
}

function parent(path: string): string {
  return path.slice(0, path.lastIndexOf("/")) || "/";
}

function join(dir: string, name: string): string {
  return dir.endsWith("/") ? dir + name : `${dir}/${name}`;
}

/**
 * While mounted, the phone's back button calls `onClose` (the layer has a history
 * entry of its own). Returns the way to close it from a button, the same way.
 */
export function useBackLayer(name: string, onClose: () => void): () => void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const key = `agentshubLayer:${name}`;
  useEffect(() => {
    history.pushState({ ...(history.state ?? {}), [key]: true }, "");
    const onPop = () => {
      if (!(history.state as Record<string, unknown> | null)?.[key]) closeRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [key]);
  return useCallback(() => {
    if ((history.state as Record<string, unknown> | null)?.[key]) history.back();
    else closeRef.current();
  }, [key]);
}

type Tab = "changes" | "folder";

interface Props {
  info: SessionInfo;
  onClose: () => void;
  /** Puts text (a file's @mention) in the input bar. */
  onMention?: (text: string) => void;
}

export function MobileFiles({ info, onClose, onMention }: Props) {
  const close = useBackLayer("files", onClose);
  const [tab, setTab] = useState<Tab>("changes");
  const [changes, setChanges] = useState<Map<string, string> | null>(null);
  const [gitError, setGitError] = useState<string | null>(null);
  const [dir, setDir] = useState(info.cwd);
  const [listing, setListing] = useState<{ entries: DirEntry[]; truncated: boolean } | { error: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const refresh = useCallback(() => {
    gitChanges(info.cwd)
      .then((r) => {
        setChanges(new Map(r.changes.map((c) => [c.path, c.status])));
        setGitError(r.root ? null : "This folder is not in a git repository.");
      })
      .catch((e) => {
        setChanges(new Map());
        setGitError(errorText(e));
      });
  }, [info.cwd]);
  useEffect(refresh, [refresh]);

  useEffect(() => {
    setListing(null);
    listDir(dir)
      .then(setListing)
      .catch((e) => setListing({ error: errorText(e) }));
  }, [dir, reload]);

  const touched = info.touched_files ?? [];
  const written = new Set(touched);
  const other = changes ? [...changes.keys()].filter((p) => !written.has(p)).sort() : [];
  const where = (path: string) => {
    const rel = relativeTo(info.cwd, parent(path));
    return rel === "." ? "" : (rel ?? parent(path));
  };

  const row = (path: string) => {
    const b = badge(changes?.get(path));
    return (
      <button key={path} className="m-file" onClick={() => setOpen(path)}>
        <File size={15} className="muted" />
        <span className="m-file-text">
          <span className={`m-file-name${b?.kind === "deleted" ? " deleted" : ""}`}>{baseName(path)}</span>
          {where(path) && <span className="m-file-dir">{where(path)}</span>}
        </span>
        {b && <span className={`file-badge ${b.kind}`} title={b.title}>{b.letter}</span>}
      </button>
    );
  };

  return (
    <div className="m-app m-layer">
      <header className="m-header">
        <button className="m-icon" aria-label="Back" onClick={close}>
          <ChevronLeft size={22} />
        </button>
        <div className="m-head-text">
          <span className="m-head-name">Files</span>
          <span className="m-head-state">{info.name}</span>
        </div>
        <button className="m-icon" aria-label="Refresh" onClick={() => (refresh(), setReload((n) => n + 1))}>
          <RefreshCw size={18} />
        </button>
      </header>
      <div className="m-tabs" role="tablist">
        <button role="tab" aria-selected={tab === "changes"} className={tab === "changes" ? "on" : ""} onClick={() => setTab("changes")}>
          Changes{changes && changes.size > 0 ? ` (${changes.size})` : ""}
        </button>
        <button role="tab" aria-selected={tab === "folder"} className={tab === "folder" ? "on" : ""} onClick={() => setTab("folder")}>
          Folder
        </button>
      </div>
      <main className="m-list">
        {tab === "changes" && (
          <>
            {changes === null && <p className="m-empty">Looking for changes…</p>}
            {touched.length > 0 && (
              <section>
                <h2 className="m-section-title">Written by the agent</h2>
                {touched.map(row)}
              </section>
            )}
            {other.length > 0 && (
              <section>
                <h2 className="m-section-title">{touched.length > 0 ? "Other uncommitted changes" : "Uncommitted changes"}</h2>
                {other.map(row)}
              </section>
            )}
            {changes !== null && touched.length === 0 && other.length === 0 && !gitError && (
              <p className="m-empty">No uncommitted changes.</p>
            )}
            {gitError && <p className="m-empty">{gitError}</p>}
          </>
        )}
        {tab === "folder" && (
          <>
            <div className="m-crumb">
              <span className="m-crumb-path">{relativeTo(info.cwd, dir) === "." ? baseName(dir) : (relativeTo(info.cwd, dir) ?? dir)}</span>
              {dir !== "/" && (
                <button className="m-icon" aria-label="Up one folder" onClick={() => setDir(parent(dir))}>
                  <CornerLeftUp size={17} />
                </button>
              )}
            </div>
            {listing === null && <p className="m-empty">Reading the folder…</p>}
            {listing && "error" in listing && <p className="m-empty">{listing.error}</p>}
            {listing &&
              "entries" in listing &&
              listing.entries.map((e) => {
                const path = join(dir, e.name);
                const b = e.dir ? null : badge(changes?.get(path));
                return (
                  <button
                    key={e.name}
                    className={`m-file${e.ignored ? " ignored" : ""}`}
                    onClick={() => (e.dir ? setDir(path) : setOpen(path))}
                  >
                    {e.dir ? <Folder size={15} className="m-folder-icon" /> : <File size={15} className="muted" />}
                    <span className="m-file-text">
                      <span className="m-file-name">{e.name}</span>
                    </span>
                    {b && <span className={`file-badge ${b.kind}`}>{b.letter}</span>}
                    {e.dir && <ChevronRight size={15} className="muted" />}
                  </button>
                );
              })}
            {listing && "entries" in listing && listing.truncated && (
              <p className="m-empty">Only the first entries are shown.</p>
            )}
          </>
        )}
      </main>
      {open && (
        <FileView
          info={info}
          path={open}
          changed={changes?.has(open) ?? false}
          onClose={() => setOpen(null)}
          onMention={
            onMention && info.status !== "exited"
              ? (text) => {
                  onMention(text);
                  // Both layers: back to the session.
                  history.go(-2);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

function FileView({
  info,
  path,
  changed,
  onClose,
  onMention,
}: {
  info: SessionInfo;
  path: string;
  changed: boolean;
  onClose: () => void;
  onMention?: (text: string) => void;
}) {
  const close = useBackLayer("file", onClose);
  const [mode, setMode] = useState<"diff" | "text">(changed ? "diff" : "text");
  const [diff, setDiff] = useState<{ diff: string; truncated: boolean } | { error: string } | null>(null);
  const [file, setFile] = useState<{ text: string | null; size: number; truncated: boolean } | { error: string } | null>(
    null,
  );

  useEffect(() => {
    if (mode === "diff" && diff === null) {
      gitDiff(path)
        .then(setDiff)
        .catch((e) => setDiff({ error: errorText(e) }));
    }
    if (mode === "text" && file === null) {
      readFile(path)
        .then(setFile)
        .catch((e) => setFile({ error: errorText(e) }));
    }
  }, [mode, path, diff, file]);

  const rel = relativeTo(info.cwd, path) ?? path;

  return (
    <div className="m-app m-layer">
      <header className="m-header">
        <button className="m-icon" aria-label="Back" onClick={close}>
          <ChevronLeft size={22} />
        </button>
        <div className="m-head-text">
          <span className="m-head-name">{baseName(path)}</span>
          <span className="m-head-state">{rel}</span>
        </div>
        {onMention && (
          <button className="m-icon" aria-label="Mention in the prompt" title="Mention in the prompt" onClick={() => onMention(mentionFor(info, path))}>
            <AtSign size={18} />
          </button>
        )}
      </header>
      <div className="m-tabs" role="tablist">
        <button role="tab" aria-selected={mode === "diff"} className={mode === "diff" ? "on" : ""} onClick={() => setMode("diff")}>
          Changes
        </button>
        <button role="tab" aria-selected={mode === "text"} className={mode === "text" ? "on" : ""} onClick={() => setMode("text")}>
          File
        </button>
      </div>
      <main className="m-code-scroll">
        {mode === "diff" && <DiffBody diff={diff} />}
        {mode === "text" && <TextBody file={file} />}
      </main>
    </div>
  );
}

function DiffBody({ diff }: { diff: { diff: string; truncated: boolean } | { error: string } | null }) {
  if (diff === null) return <p className="m-empty">Reading the changes…</p>;
  if ("error" in diff) return <p className="m-empty">{diff.error}</p>;
  if (!diff.diff) return <p className="m-empty">No uncommitted changes in this file.</p>;
  return (
    <>
      <DiffLines text={diff.diff} />
      {diff.truncated && <p className="m-empty">The diff is too long: only its beginning is shown.</p>}
    </>
  );
}

/** A unified diff, line by line, with git's headers left out. */
export function DiffLines({ text }: { text: string }) {
  const lines = text.replace(/\n$/, "").split("\n");
  const start = lines.findIndex((l) => l.startsWith("@@"));
  return (
    <div className="m-code">
      {(start < 0 ? lines : lines.slice(start)).map((line, i) => {
        const kind = line.startsWith("@@")
          ? "hunk"
          : line.startsWith("+")
            ? "add"
            : line.startsWith("-")
              ? "del"
              : line.startsWith("\\")
                ? "meta"
                : "";
        return (
          <div key={i} className={`m-code-line ${kind}`}>
            {line || " "}
          </div>
        );
      })}
    </div>
  );
}

const LINES_SHOWN = 6000;

function TextBody({ file }: { file: { text: string | null; size: number; truncated: boolean } | { error: string } | null }) {
  if (file === null) return <p className="m-empty">Reading the file…</p>;
  if ("error" in file) return <p className="m-empty">{file.error}</p>;
  if (file.text === null) return <p className="m-empty">Not a text file ({Math.ceil(file.size / 1024)} KB).</p>;
  const lines = file.text.replace(/\n$/, "").split("\n");
  return (
    <>
      <div className="m-code numbered">
        {lines.slice(0, LINES_SHOWN).map((line, i) => (
          <div key={i} className="m-code-line">
            <span className="m-code-num">{i + 1}</span>
            <span className="m-code-text">{line || " "}</span>
          </div>
        ))}
      </div>
      {(file.truncated || lines.length > LINES_SHOWN) && (
        <p className="m-empty">The file is long: only its beginning is shown.</p>
      )}
    </>
  );
}

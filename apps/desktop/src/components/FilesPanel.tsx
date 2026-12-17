// Files panel: beside the terminals, for the focused session. Files the agent wrote,
// other uncommitted changes, the session's folder as a tree, and the folders claude
// keeps for the conversation (scratchpad…). Read-only: files open in the user's
// editor, or go into the prompt as an @mention.

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { AtSign, ChevronDown, ChevronRight, Copy, ExternalLink, FolderOpen, RefreshCw, X } from "lucide-react";
import { copyText } from "../clipboard";
import { IS_DESKTOP } from "../platform";
import { showToast } from "../actions";
import { gitChanges, listDir, openFile, openFolder, revealFile, sessionFolders } from "../daemon";
import { baseName, tildePath } from "../format";
import type { DirEntry, SessionFolder, SessionInfo } from "../protocol";
import { FILES_WIDTH, useApp } from "../store";
import { mentionFor, pasteInto, relativeTo } from "../terminals";

/** Drag data type of a file dragged from the panel (dropped on a terminal: @mention). */
export const FILE_DRAG = "application/x-pastre-file";

type Listing = { entries: DirEntry[]; truncated: boolean } | { error: string };

/** Folders opened in the tree, per session, kept while switching sessions. */
const openedBySession = new Map<string, Set<string>>();

function errorText(e: unknown): string {
  return String(e).replace(/^Error: /, "");
}

function join(dir: string, name: string): string {
  return dir.endsWith("/") ? dir + name : `${dir}/${name}`;
}

function parent(path: string): string {
  return path.slice(0, path.lastIndexOf("/")) || "/";
}

/** Letter, color class and meaning of git's two-letter status. */
export function badge(status: string | undefined): { letter: string; kind: string; title: string } | null {
  if (!status) return null;
  if (status === "??") return { letter: "U", kind: "added", title: "Untracked" };
  if (status.includes("D")) return { letter: "D", kind: "deleted", title: "Deleted" };
  if (status.includes("A")) return { letter: "A", kind: "added", title: "Added" };
  return { letter: "M", kind: "modified", title: "Modified" };
}

export function FilesPanel() {
  const info = useApp((s) => (s.active ? s.sessions[s.active] : undefined));
  const width = useApp((s) => s.filesWidth);
  return (
    <aside className="files-panel" style={{ width }}>
      <ResizeHandle />
      {info ? <SessionFiles key={info.id} info={info} /> : <div className="files-note">No session in view.</div>}
    </aside>
  );
}

function SessionFiles({ info }: { info: SessionInfo }) {
  const root = info.cwd;
  const [listings, setListings] = useState<Record<string, Listing>>({});
  const [opened, setOpened] = useState<Set<string>>(() => openedBySession.get(info.id) ?? new Set());
  const [changes, setChanges] = useState<Map<string, string>>(new Map());
  const [gitError, setGitError] = useState<string | null>(null);
  const [otherOpen, setOtherOpen] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [folders, setFolders] = useState<SessionFolder[]>([]);
  const openedRef = useRef(opened);
  openedRef.current = opened;

  useEffect(() => {
    openedBySession.set(info.id, opened);
  }, [info.id, opened]);

  const load = useCallback(async (dir: string) => {
    try {
      const listing = await listDir(dir);
      setListings((l) => ({ ...l, [dir]: listing }));
    } catch (e) {
      setListings((l) => ({ ...l, [dir]: { error: errorText(e) } }));
    }
  }, []);

  const refresh = useCallback(() => {
    gitChanges(root)
      .then((r) => {
        setChanges(new Map(r.changes.map((c) => [c.path, c.status])));
        setGitError(null);
      })
      .catch((e) => setGitError(errorText(e)));
    for (const dir of [root, ...openedRef.current]) void load(dir);
    if (info.agent === "claude") {
      sessionFolders(info.id)
        .then(setFolders)
        .catch(() => setFolders([]));
    }
  }, [root, load, info.id, info.agent]);

  // On open, when the agent writes a file, when a turn ends, and when the window comes back.
  const touched = info.touched_files ?? [];
  const writes = `${touched.length}:${touched[0] ?? ""}`;
  const settled = info.status !== "working" && info.status !== "starting";
  useEffect(() => {
    const t = window.setTimeout(refresh, 200);
    return () => window.clearTimeout(t);
  }, [refresh, writes, settled]);
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  const toggle = (dir: string) => {
    const next = new Set(opened);
    if (next.has(dir)) next.delete(dir);
    else {
      next.add(dir);
      if (!listings[dir]) void load(dir);
    }
    setOpened(next);
  };

  // Folders holding changes get a dot.
  const changedDirs = useMemo(() => {
    const dirs = new Set<string>();
    for (const path of changes.keys()) {
      for (let d = parent(path); d.length > 1 && !dirs.has(d); d = parent(d)) dirs.add(d);
    }
    return dirs;
  }, [changes]);

  const written = new Set(touched);
  const other = [...changes.keys()].filter((p) => !written.has(p)).sort();
  const rowProps = { info, selected, onSelect: setSelected };

  return (
    <>
      <div className="files-head">
        <FolderOpen size={14} />
        <span className="files-title" title={root}>
          {baseName(root)}
        </span>
        <button className="icon-button small" title="Refresh" onClick={refresh}>
          <RefreshCw size={13} />
        </button>
        <button className="icon-button small" title="Hide files (Ctrl+Shift+F)" onClick={() => useApp.setState({ filesOpen: false })}>
          <X size={14} />
        </button>
      </div>
      <div className="files-scroll">
        {touched.length > 0 && (
          <section className="files-section">
            <h4>
              Written by the agent <span className="files-count">{touched.length}</span>
            </h4>
            {touched.map((p) => (
              <FileRow key={p} path={p} status={changes.get(p)} flat {...rowProps} />
            ))}
          </section>
        )}
        {other.length > 0 && (
          <section className="files-section">
            <h4 className="toggle" onClick={() => setOtherOpen(!otherOpen)}>
              {otherOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              {touched.length > 0 ? "Other uncommitted changes" : "Uncommitted changes"}
              <span className="files-count">{other.length}</span>
            </h4>
            {otherOpen && other.map((p) => <FileRow key={p} path={p} status={changes.get(p)} flat {...rowProps} />)}
          </section>
        )}
        {gitError && <div className="files-note error">{gitError}</div>}
        <section className="files-section">
          <h4>Folder</h4>
          <Tree
            dir={root}
            depth={0}
            listings={listings}
            opened={opened}
            changes={changes}
            changedDirs={changedDirs}
            onToggle={toggle}
            rowProps={rowProps}
          />
        </section>
        {folders.length > 0 && (
          <section className="files-section">
            <h4>Claude's folders</h4>
            {folders.map((folder) => (
              <div key={folder.path}>
                <div
                  className="file-row dir agent-folder"
                  style={{ paddingLeft: 8 }}
                  title={`${tildePath(folder.path)}\n${folder.hint}`}
                  onClick={() => toggle(folder.path)}
                >
                  {opened.has(folder.path) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span className="file-name">{folder.label}</span>
                  <span className="file-folder">{folder.hint}</span>
                  <span className="file-actions">
                    <button
                      title="Copy path"
                      onClick={(e) => {
                        e.stopPropagation();
                        copyText(folder.path)
                          .then(() => showToast("Path copied"))
                          .catch((err) => showToast(errorText(err)));
                      }}
                    >
                      <Copy size={12} />
                    </button>
                    {IS_DESKTOP && (
                      <button
                        title="Open in the file manager"
                        onClick={(e) => {
                          e.stopPropagation();
                          openFolder(folder.path).catch((err) => showToast(errorText(err)));
                        }}
                      >
                        <FolderOpen size={12} />
                      </button>
                    )}
                  </span>
                </div>
                {opened.has(folder.path) && (
                  <Tree
                    dir={folder.path}
                    depth={1}
                    listings={listings}
                    opened={opened}
                    changes={changes}
                    changedDirs={changedDirs}
                    onToggle={toggle}
                    rowProps={rowProps}
                  />
                )}
              </div>
            ))}
          </section>
        )}
      </div>
    </>
  );
}

interface RowProps {
  info: SessionInfo;
  selected: string | null;
  onSelect: (path: string) => void;
}

function Tree({
  dir,
  depth,
  listings,
  opened,
  changes,
  changedDirs,
  onToggle,
  rowProps,
}: {
  dir: string;
  depth: number;
  listings: Record<string, Listing>;
  opened: Set<string>;
  changes: Map<string, string>;
  changedDirs: Set<string>;
  onToggle: (dir: string) => void;
  rowProps: RowProps;
}) {
  const listing = listings[dir];
  const pad = { paddingLeft: 8 + depth * 14 };
  if (!listing) return <div className="files-note" style={pad}>Loading…</div>;
  if ("error" in listing) return <div className="files-note error" style={pad}>{listing.error}</div>;
  if (listing.entries.length === 0) return <div className="files-note" style={pad}>Empty</div>;
  return (
    <>
      {listing.entries.map((e) => {
        const path = join(dir, e.name);
        if (!e.dir) {
          return <FileRow key={path} path={path} status={changes.get(path)} depth={depth} ignored={e.ignored} {...rowProps} />;
        }
        const open = opened.has(path);
        return (
          <div key={path}>
            <div
              className={`file-row dir${e.ignored ? " ignored" : ""}`}
              style={pad}
              title={tildePath(path)}
              onClick={() => onToggle(path)}
            >
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span className="file-name">{e.name}</span>
              {changedDirs.has(path) && <span className="file-dot" title="Contains changes" />}
            </div>
            {open && (
              <Tree
                dir={path}
                depth={depth + 1}
                listings={listings}
                opened={opened}
                changes={changes}
                changedDirs={changedDirs}
                onToggle={onToggle}
                rowProps={rowProps}
              />
            )}
          </div>
        );
      })}
      {listing.truncated && <div className="files-note" style={pad}>More files not shown</div>}
    </>
  );
}

function FileRow({
  path,
  status,
  info,
  selected,
  onSelect,
  depth = 0,
  flat = false,
  ignored = false,
}: RowProps & { path: string; status?: string; depth?: number; flat?: boolean; ignored?: boolean }) {
  const b = badge(status);
  const rel = relativeTo(info.cwd, path);
  // Flat lists show the name, then its folder dimmed.
  const folder = flat ? (rel ? (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "") : tildePath(parent(path))) : "";
  const canInsert = info.status !== "exited";
  const insert = () => pasteInto(info.id, mentionFor(info, path));
  const open = () => openFile(path).catch((e) => showToast(errorText(e)));
  const onDragStart = (e: DragEvent) => {
    e.dataTransfer.setData(FILE_DRAG, path);
    e.dataTransfer.setData("text/plain", path);
    e.dataTransfer.effectAllowed = "copy";
  };
  const classes = ["file-row", selected === path && "selected", ignored && "ignored", b?.kind === "deleted" && "deleted"]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className={classes}
      style={{ paddingLeft: flat ? 12 : 8 + depth * 14 + 17 }}
      title={`${tildePath(path)}\nDouble-click: open · drag onto the terminal: mention it`}
      draggable
      onDragStart={onDragStart}
      onClick={() => onSelect(path)}
      onDoubleClick={IS_DESKTOP ? open : undefined}
    >
      <span className="file-name">{baseName(path)}</span>
      {folder && <span className="file-folder">{folder}</span>}
      <span className="file-actions">
        {canInsert && (
          <button title="Mention in the prompt (@)" onClick={(e) => (e.stopPropagation(), insert())}>
            <AtSign size={12} />
          </button>
        )}
        {IS_DESKTOP && (
          <button title="Open" onClick={(e) => (e.stopPropagation(), void open())}>
            <ExternalLink size={12} />
          </button>
        )}
        <button
          title="Copy path"
          onClick={(e) => {
            e.stopPropagation();
            copyText(path)
              .then(() => showToast("Path copied"))
              .catch((err) => showToast(errorText(err)));
          }}
        >
          <Copy size={12} />
        </button>
        {IS_DESKTOP && (
          <button
            title="Show in the file manager"
            onClick={(e) => {
              e.stopPropagation();
              revealFile(path).catch((err) => showToast(errorText(err)));
            }}
          >
            <FolderOpen size={12} />
          </button>
        )}
      </span>
      {b && (
        <span className={`file-badge ${b.kind}`} title={b.title}>
          {b.letter}
        </span>
      )}
    </div>
  );
}

/** Drag the panel's left edge to resize it. */
function ResizeHandle() {
  return (
    <div
      className="files-resize"
      title="Drag to resize"
      onDoubleClick={() => useApp.setState({ filesWidth: FILES_WIDTH.initial })}
      onPointerDown={(e) => {
        e.preventDefault();
        const handle = e.currentTarget;
        const startX = e.clientX;
        const startWidth = useApp.getState().filesWidth;
        handle.setPointerCapture(e.pointerId);
        handle.classList.add("dragging");
        const move = (ev: PointerEvent) => {
          const width = Math.min(FILES_WIDTH.max, Math.max(FILES_WIDTH.min, startWidth + startX - ev.clientX));
          useApp.setState({ filesWidth: width });
        };
        const up = () => {
          handle.classList.remove("dragging");
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", up);
          handle.removeEventListener("pointercancel", up);
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", up);
        handle.addEventListener("pointercancel", up);
      }}
    />
  );
}

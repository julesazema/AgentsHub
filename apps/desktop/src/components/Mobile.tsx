import type { Terminal } from "@xterm/xterm";
import {
  ChevronLeft,
  FolderGit2,
  FolderOpen,
  History,
  MoreVertical,
  Play,
  Plus,
  RotateCcw,
  SendHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { closeSession, launch, openContextMenu, restartSession } from "../actions";
import { useDaemon } from "../useDaemon";
import { recentDirs, request, sendInput } from "../daemon";
import { baseName, duration, tildePath, useNow } from "../format";
import { setLayout } from "../platform";
import { AGENT_LABEL, profileSpec, type RecentDir, type SessionId, type SessionInfo } from "../protocol";
import { byProject, needsYou, stateLine } from "../sessionText";
import { useApp, type MenuItem } from "../store";
import { terminals } from "../terminals";
import { disablePush, enablePush, pushState, type PushState } from "../web/push";
import { ConfirmDialog } from "./ConfirmDialog";
import { ContextMenu } from "./ContextMenu";
import { Conversations } from "./Conversations";
import { HistoryDialog } from "./HistoryDialog";
import { MobileTerminal, READABLE_FONT, promptChoices } from "./MobileTerminal";
import { Settings } from "./Settings";
import { StatusDot } from "./StatusDot";
import "./Mobile.css";

const FIT_KEY = "agentshub.mobileFit";

/** The phone layout: the sessions, then one session full screen with an input bar. */
export function MobileApp() {
  useDaemon();
  useViewportHeight();
  const session = useApp((s) => (!s.home && s.active && s.sessions[s.active] ? s.active : null));
  const settingsOpen = useApp((s) => s.settingsOpen);
  const conversationsOpen = useApp((s) => s.conversationsOpen);
  const historyFor = useApp((s) => s.historyFor);
  const toast = useApp((s) => s.toast);
  const [starting, setStarting] = useState(false);

  // Opens on the list, whatever the desktop layout last showed in this browser.
  useEffect(() => useApp.setState({ home: true }), []);

  // The phone's back button leaves a session for the list.
  useEffect(() => {
    if (!session) return;
    history.pushState({ agentshubSession: session }, "");
    const onPop = () => useApp.setState({ home: true });
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [session]);

  return (
    <>
      {session ? <SessionScreen key={session} id={session} /> : <ListScreen onNew={() => setStarting(true)} />}
      {starting && <NewSession onClose={() => setStarting(false)} />}
      {settingsOpen && <Settings />}
      {conversationsOpen && <Conversations />}
      {historyFor && <HistoryDialog session={historyFor} />}
      {toast && <div className="toast">{toast}</div>}
      <ContextMenu />
      <ConfirmDialog />
    </>
  );
}

/** Tracks the visible height (it shrinks under the on-screen keyboard, on iOS too). */
function useViewportHeight() {
  useEffect(() => {
    const vv = window.visualViewport;
    const set = () =>
      document.documentElement.style.setProperty("--m-vh", `${Math.round(vv?.height ?? window.innerHeight)}px`);
    set();
    vv?.addEventListener("resize", set);
    window.addEventListener("resize", set);
    return () => {
      vv?.removeEventListener("resize", set);
      window.removeEventListener("resize", set);
      document.documentElement.style.removeProperty("--m-vh");
    };
  }, []);
}

function back() {
  if ((history.state as { agentshubSession?: string } | null)?.agentshubSession) history.back();
  else useApp.setState({ home: true });
}

function ConnectionDot() {
  const connection = useApp((s) => s.connection);
  const label =
    connection === "connected" ? "Connected" : connection === "connecting" ? "Connecting…" : "Reconnecting…";
  return <span className={`m-conn ${connection}`} title={label} aria-label={label} />;
}

/** Notifications on this device: where they stand, and the menu entry that changes it. */
function useNotificationsItem(): MenuItem | null {
  const [state, setState] = useState<PushState | null>(null);
  useEffect(() => {
    pushState()
      .then(setState)
      .catch(() => setState("unsupported"));
  }, []);
  if (state === null || state === "unsupported") return null;
  const toast = (text: string) => useApp.setState({ toast: text });
  const run = () => {
    if (state === "install-first") {
      useApp.setState({
        confirm: {
          title: "Add AgentsHub to your Home Screen",
          body: "On iPhone, only apps on the Home Screen get notifications.\nTap Share, then “Add to Home Screen”, open AgentsHub from there and turn notifications on.",
          confirmLabel: "OK",
          onConfirm: () => {},
        },
      });
    } else if (state === "denied") {
      toast("Notifications are blocked for this site: allow them in the browser's settings.");
    } else if (state === "on") {
      disablePush()
        .then(() => (setState("off"), toast("Notifications off on this device")))
        .catch((e) => toast(String(e).replace(/^Error: /, "")));
    } else {
      enablePush()
        .then(() => (setState("on"), toast("Notifications on: you'll hear when a session needs you")))
        .catch((e) => {
          toast(String(e).replace(/^Error: /, ""));
          pushState().then(setState).catch(() => {});
        });
    }
  };
  return { label: state === "on" ? "Turn off notifications" : "Turn on notifications", run };
}

function ListScreen({ onNew }: { onNew: () => void }) {
  const notifications = useNotificationsItem();
  const sessions = useApp((s) => s.sessions);
  const tabs = useApp((s) => s.tabs);
  const connection = useApp((s) => s.connection);
  const now = useNow(1000);

  const all = byProject(tabs, sessions).flatMap((g) => g.sessions);
  const urgent = all.filter(needsYou).sort((a, b) => Number(b.status === "waiting") - Number(a.status === "waiting"));
  const groups = byProject(tabs, sessions)
    .map((g) => ({ ...g, sessions: g.sessions.filter((s) => !needsYou(s)) }))
    .filter((g) => g.sessions.length > 0);

  const menu = (e: React.MouseEvent) =>
    openContextMenu(e, [
      ...(notifications ? [notifications] : []),
      { label: "Open a conversation…", run: () => useApp.setState({ conversationsOpen: true }) },
      { label: "Settings", run: () => useApp.setState({ settingsOpen: true }) },
      { label: "Desktop layout", run: () => setLayout("desktop") },
    ]);

  return (
    <div className="m-app">
      <header className="m-header">
        <span className="m-title">AgentsHub</span>
        <ConnectionDot />
        <span className="m-spacer" />
        <button className="m-icon" aria-label="Menu" onClick={menu}>
          <MoreVertical size={20} />
        </button>
      </header>
      <main className="m-list">
        {connection !== "connected" && all.length === 0 && <p className="m-empty">Connecting to your computer…</p>}
        {connection === "connected" && all.length === 0 && (
          <p className="m-empty">No sessions running. Start one with the button below.</p>
        )}
        {urgent.length > 0 && (
          <section>
            <h2 className="m-section-title">Needs you</h2>
            {urgent.map((info) => (
              <SessionRow key={info.id} info={info} now={now} showProject />
            ))}
          </section>
        )}
        {groups.map((g) => (
          <section key={g.path}>
            <h2 className="m-section-title">
              <FolderGit2 size={13} /> {baseName(g.path)}
            </h2>
            {g.sessions.map((info) => (
              <SessionRow key={info.id} info={info} now={now} />
            ))}
          </section>
        ))}
      </main>
      <button className="m-fab primary" onClick={onNew}>
        <Plus size={18} /> New session
      </button>
    </div>
  );
}

function SessionRow({ info, now, showProject = false }: { info: SessionInfo; now: number; showProject?: boolean }) {
  return (
    <button
      className={`m-row${needsYou(info) ? " needs-you" : ""}`}
      onClick={() => useApp.getState().activate(info.id)}
    >
      <StatusDot status={info.status} attention={info.attention} />
      <span className="m-row-main">
        <span className="m-row-top">
          <span className="m-row-name">{info.name}</span>
          <span className="m-row-age">{duration(now - info.created_at_ms)}</span>
        </span>
        <span className={`m-row-state ${info.status}`}>{stateLine(info, now)}</span>
        {info.last_prompt && <span className="m-row-prompt">{info.last_prompt}</span>}
        <span className="m-row-foot">
          <span className={`agent-badge ${info.agent}`}>{AGENT_LABEL[info.agent]}</span>
          {showProject && <span>{baseName(info.project ?? info.cwd)}</span>}
          {info.worktree && <span>⎇ {info.worktree.branch}</span>}
        </span>
      </span>
    </button>
  );
}

/** Keys a phone keyboard lacks, as the terminal sends them. */
const KEYS: { label: string; title: string; data: string | ((t?: Terminal) => string) }[] = [
  { label: "Esc", title: "Escape", data: "\x1b" },
  { label: "Tab", title: "Tab", data: "\t" },
  { label: "⇧Tab", title: "Shift+Tab (claude: change mode)", data: "\x1b[Z" },
  { label: "↑", title: "Up", data: (t) => (t?.modes.applicationCursorKeysMode ? "\x1bOA" : "\x1b[A") },
  { label: "↓", title: "Down", data: (t) => (t?.modes.applicationCursorKeysMode ? "\x1bOB" : "\x1b[B") },
  { label: "←", title: "Left", data: (t) => (t?.modes.applicationCursorKeysMode ? "\x1bOD" : "\x1b[D") },
  { label: "→", title: "Right", data: (t) => (t?.modes.applicationCursorKeysMode ? "\x1bOC" : "\x1b[C") },
  { label: "^C", title: "Ctrl+C", data: "\x03" },
  { label: "⏎", title: "Enter", data: "\r" },
];

function send(id: SessionId, data: string) {
  sendInput(id, data).catch((e) => useApp.setState({ toast: String(e) }));
}

function SessionScreen({ id }: { id: SessionId }) {
  const info = useApp((s) => s.sessions[id]);
  const now = useNow(1000);
  const [text, setText] = useState("");
  const [fitWidth, setFitWidth] = useState(() => localStorage.getItem(FIT_KEY) !== "0");
  const [choices, setChoices] = useState<{ key: string; label: string }[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const waiting = info?.status === "waiting";

  // The choices on screen may already be there when the session starts waiting.
  useEffect(() => {
    const t = terminals.get(id);
    setChoices(waiting && t ? promptChoices(t) : []);
  }, [id, waiting]);

  if (!info) return null;
  const exited = info.status === "exited";

  const submit = () => {
    if (text) {
      send(id, text);
      // Apart, so the agent takes Enter as "send" and not as part of a paste.
      window.setTimeout(() => send(id, "\r"), 40);
    } else {
      send(id, "\r");
    }
    setText("");
  };

  const toggleFit = () => {
    localStorage.setItem(FIT_KEY, fitWidth ? "0" : "1");
    setFitWidth(!fitWidth);
  };

  const fitToScreen = () => {
    const el = document.querySelector(".m-term");
    const t = terminals.get(id);
    if (!el || !t) return;
    const cell = (t.element?.querySelector(".xterm-screen")?.clientWidth ?? 0) / t.cols;
    const ratio = cell / (t.options.fontSize ?? READABLE_FONT) || 0.6;
    const cols = Math.max(30, Math.floor((el.clientWidth - 8) / (READABLE_FONT * ratio)));
    const rows = Math.max(10, Math.floor(el.clientHeight / (READABLE_FONT * 1.15 * 1.02)));
    request({ method: "resize", params: { session: id, cols, rows } }).catch((e) =>
      useApp.setState({ toast: String(e) }),
    );
  };

  const menu = (e: React.MouseEvent) =>
    openContextMenu(e, [
      { label: "Fit the session to this screen", hint: "the computer gets it back on focus", run: fitToScreen },
      { label: "Activity", run: () => useApp.setState({ historyFor: id }) },
      exited
        ? { label: "Close", run: () => closeSession(id) }
        : { label: "Stop the session…", run: () => closeSession(id) },
    ]);

  return (
    <div className="m-app m-session">
      <header className="m-header">
        <button className="m-icon" aria-label="Back" onClick={back}>
          <ChevronLeft size={22} />
        </button>
        <div className="m-head-text">
          <span className="m-head-name">
            <StatusDot status={info.status} attention={info.attention} /> {info.name}
          </span>
          <span className={`m-head-state ${info.status}`}>{stateLine(info, now)}</span>
        </div>
        <button
          className="m-icon"
          aria-label={fitWidth ? "Larger text" : "Whole width"}
          title={fitWidth ? "Larger text (scrolls sideways)" : "Show the whole width"}
          onClick={toggleFit}
        >
          {fitWidth ? <ZoomIn size={19} /> : <ZoomOut size={19} />}
        </button>
        <button className="m-icon" aria-label="Menu" onClick={menu}>
          <MoreVertical size={20} />
        </button>
      </header>

      {exited && (
        <div className="m-exited">
          <span>{stateLine(info, now)}</span>
          <button onClick={() => restartSession(id)}>
            <RotateCcw size={14} /> Restart
          </button>
          <button onClick={() => closeSession(id)}>
            <X size={14} /> Close
          </button>
        </div>
      )}

      <MobileTerminal
        id={id}
        fitWidth={fitWidth}
        onScreen={(t) => setChoices(useApp.getState().sessions[id]?.status === "waiting" ? promptChoices(t) : [])}
      />

      {!exited && (
        <div className="m-controls">
          {waiting && choices.length > 0 && (
            <div className="m-choices">
              {choices.map((c) => (
                <button key={c.key} onClick={() => send(id, c.key)}>
                  <span className="m-choice-key">{c.key}</span> {c.label}
                </button>
              ))}
            </div>
          )}
          <div className="m-keys">
            {KEYS.map((k) => (
              <button
                key={k.label}
                title={k.title}
                aria-label={k.title}
                // Keep the on-screen keyboard open while tapping keys.
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => send(id, typeof k.data === "string" ? k.data : k.data(terminals.get(id)))}
              >
                {k.label}
              </button>
            ))}
          </div>
          <form
            className="m-input"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <input
              ref={input}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={info.agent === "custom" ? "Command" : `Message ${AGENT_LABEL[info.agent]}`}
              enterKeyHint="send"
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
            />
            <button className="primary" type="submit" aria-label="Send" onPointerDown={(e) => e.preventDefault()}>
              <SendHorizontal size={18} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

/** Start a session: a recent folder and an agent. */
function NewSession({ onClose }: { onClose: () => void }) {
  const profiles = useApp((s) => s.profiles);
  const [recent, setRecent] = useState<RecentDir[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    recentDirs()
      .then(setRecent)
      .catch(() => setRecent([]));
  }, []);

  const start = (profile: (typeof profiles)[number], cwd: string) => {
    setBusy(true);
    launch(profileSpec(profile, cwd))
      .then(onClose)
      .catch((e) => {
        useApp.setState({ toast: `Could not start: ${String(e).replace(/^Error: /, "")}` });
        setBusy(false);
      });
  };

  return (
    <div className="m-sheet-backdrop" onClick={onClose}>
      <div className="m-sheet" onClick={(e) => e.stopPropagation()}>
        <header className="m-sheet-head">
          <span className="m-title">New session</span>
          <span className="m-spacer" />
          <button className="m-icon" aria-label="Close" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        <div className="m-sheet-body">
          {recent === null && <p className="m-empty">Looking for your folders…</p>}
          {recent?.length === 0 && (
            <p className="m-empty">Folders you start sessions in on the computer show up here.</p>
          )}
          {recent?.slice(0, 12).map((d) => (
            <div className="m-folder" key={d.path}>
              <div className="m-folder-name">
                <FolderOpen size={14} /> <span className="strong">{baseName(d.path)}</span>
                <span className="muted small">{tildePath(d.path)}</span>
              </div>
              <div className="m-folder-actions">
                {profiles.slice(0, 4).map((p) => (
                  <button key={p.name} disabled={busy} onClick={() => start(p, d.path)}>
                    <Play size={12} /> {p.name}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <button
            className="m-sheet-link"
            onClick={() => {
              onClose();
              useApp.setState({ conversationsOpen: true });
            }}
          >
            <History size={15} /> Resume a conversation…
          </button>
        </div>
      </div>
    </div>
  );
}

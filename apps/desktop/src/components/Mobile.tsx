import type { Terminal } from "@xterm/xterm";
import {
  ChevronLeft,
  Copy,
  FolderGit2,
  FolderOpen,
  History,
  ImagePlus,
  LoaderCircle,
  MessagesSquare,
  MoreVertical,
  Play,
  Plus,
  RotateCcw,
  SendHorizontal,
  SquareTerminal,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { closeSession, launch, openContextMenu, restartSession } from "../actions";
import { useDaemon } from "../useDaemon";
import { copyText } from "../clipboard";
import { recentDirs, request, sendInput, uploadPicture } from "../daemon";
import { baseName, duration, tildePath, useNow } from "../format";
import { phoneView, setLayout, type PhoneView } from "../platform";
import { AGENT_LABEL, profileSpec, type RecentDir, type SessionId, type SessionInfo } from "../protocol";
import { byProject, needsYou, stateLine } from "../sessionText";
import { useApp, type MenuItem } from "../store";
import { terminals } from "../terminals";
import { asPaste, pictureReference, preparePicture } from "../web/pictures";
import { disablePush, enablePush, pushState, type PushState } from "../web/push";
import { ConfirmDialog } from "./ConfirmDialog";
import { Toast } from "./Toast";
import { ContextMenu } from "./ContextMenu";
import { Conversations } from "./Conversations";
import { HistoryDialog } from "./HistoryDialog";
import { MobileChat } from "./MobileChat";
import { MobileFiles, useBackLayer } from "./MobileFiles";
import { MobileTerminal, READABLE_FONT, promptChoices, terminalText } from "./MobileTerminal";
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
  const [starting, setStarting] = useState(false);

  // Opens on the list, whatever the desktop layout last showed in this browser.
  useEffect(() => useApp.setState({ home: true }), []);

  // The phone's back button leaves a session for the list.
  useEffect(() => {
    if (!session) return;
    history.pushState({ agentshubSession: session }, "");
    // Leaving one of the session's layers (files…) keeps the session.
    const onPop = () => {
      if (!(history.state as { agentshubSession?: string } | null)?.agentshubSession) useApp.setState({ home: true });
    };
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
      <Toast />
      <ContextMenu />
      <ConfirmDialog />
    </>
  );
}

/** A field that brings up the on-screen keyboard. */
function isTextField(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !["button", "checkbox", "radio", "file", "range", "submit"].includes(el.type);
  return (el as HTMLElement).isContentEditable;
}

/**
 * While the keyboard is open, keeps the app over the part of the screen still
 * visible: iOS shrinks it and shifts it down the page to bring the field into
 * view, and the app follows both (`html.m-keyboard`, `--m-vtop`, `--m-vh`), else
 * its input bar would end up at the top of the screen. The rest of the time the
 * app fills the screen: in an iPhone Home Screen app, iOS reports a visible
 * height short of the screen.
 */
function useViewportHeight() {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    const set = () => {
      const height = vv?.height ?? window.innerHeight;
      const top = Math.max(0, vv?.offsetTop ?? 0);
      const keyboard = isTextField(document.activeElement) && (root.clientHeight - height > 100 || top > 0);
      root.classList.toggle("m-keyboard", keyboard);
      if (keyboard) {
        root.style.setProperty("--m-vh", `${Math.round(height)}px`);
        root.style.setProperty("--m-vtop", `${Math.round(top)}px`);
      } else {
        root.style.removeProperty("--m-vh");
        root.style.removeProperty("--m-vtop");
        // Nothing should stay scrolled once the keyboard is gone.
        if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
      }
    };
    // Focus changes come before the keyboard has moved: look again once it has.
    const soon = () => {
      set();
      window.setTimeout(set, 300);
    };
    set();
    vv?.addEventListener("resize", set);
    vv?.addEventListener("scroll", set);
    window.addEventListener("resize", set);
    window.addEventListener("focusin", soon);
    window.addEventListener("focusout", soon);
    return () => {
      vv?.removeEventListener("resize", set);
      vv?.removeEventListener("scroll", set);
      window.removeEventListener("resize", set);
      window.removeEventListener("focusin", soon);
      window.removeEventListener("focusout", soon);
      root.classList.remove("m-keyboard");
      root.style.removeProperty("--m-vh");
      root.style.removeProperty("--m-vtop");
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

  const projectOrder = useApp((s) => s.projectOrder);
  const all = byProject(tabs, sessions, projectOrder).flatMap((g) => g.sessions);
  const urgent = all.filter(needsYou).sort((a, b) => Number(b.status === "waiting") - Number(a.status === "waiting"));
  const groups = byProject(tabs, sessions, projectOrder)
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

/** A picture chosen for the next message: sent to the computer at once. */
interface Picture {
  key: number;
  url: string;
  status: "sending" | "ready" | "error";
  path?: string;
  error?: string;
}

let pictureKey = 0;
const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

function SessionScreen({ id }: { id: SessionId }) {
  const info = useApp((s) => s.sessions[id]);
  const now = useNow(1000);
  const [text, setText] = useState("");
  const [fitWidth, setFitWidth] = useState(() => localStorage.getItem(FIT_KEY) !== "0");
  const [view, setView] = useState<PhoneView>(() => (info?.agent === "claude" ? phoneView() : "terminal"));
  const [choices, setChoices] = useState<{ key: string; label: string }[]>([]);
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [layer, setLayer] = useState<"files" | "text" | null>(null);
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const waiting = info?.status === "waiting";

  // The choices on screen may already be there when the session starts waiting.
  useEffect(() => {
    const t = terminals.get(id);
    setChoices(waiting && t ? promptChoices(t) : []);
  }, [id, waiting]);

  // Pictures not sent are let go with the screen.
  const picturesRef = useRef(pictures);
  picturesRef.current = pictures;
  useEffect(() => () => picturesRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  if (!info) return null;
  const exited = info.status === "exited";
  const chat = view === "chat" && info.agent === "claude";
  const toast = (message: string) => useApp.setState({ toast: message });

  const addPictures = (files: File[]) => {
    for (const file of files) {
      if (!file.type.startsWith("image/")) {
        toast("Only pictures can be sent");
        continue;
      }
      const key = ++pictureKey;
      const update = (change: Partial<Picture>) =>
        setPictures((ps) => ps.map((p) => (p.key === key ? { ...p, ...change } : p)));
      setPictures((ps) => [...ps, { key, url: URL.createObjectURL(file), status: "sending" }]);
      preparePicture(file, file.name || "picture")
        .then(({ name, data }) => uploadPicture(name, data))
        .then((path) => update({ status: "ready", path }))
        .catch((e) => update({ status: "error", error: String(e).replace(/^Error: /, "") }));
    }
  };

  const removePicture = (key: number) =>
    setPictures((ps) => {
      const gone = ps.find((p) => p.key === key);
      if (gone) URL.revokeObjectURL(gone.url);
      return ps.filter((p) => p.key !== key);
    });

  const uploading = pictures.some((p) => p.status === "sending");

  const submit = async () => {
    if (uploading || sending) return;
    const ready = pictures.filter((p) => p.status === "ready" && p.path);
    const message = text;
    setText("");
    setSending(true);
    try {
      if (message) {
        send(id, ready.length > 0 && !message.endsWith(" ") ? `${message} ` : message);
        // Apart, so the agent takes Enter as "send" and not as part of a paste.
        await wait(40);
      }
      // Then each picture as a paste of its path (claude shows it as [Image #1]),
      // a moment apart so the agent has read one before the next comes.
      const bracketed = terminals.get(id)?.modes.bracketedPasteMode ?? false;
      for (const p of ready) {
        send(id, asPaste(pictureReference(info, p.path!), bracketed));
        await wait(350);
      }
      if (ready.length > 0) {
        pictures.forEach((p) => URL.revokeObjectURL(p.url));
        setPictures([]);
      }
      send(id, "\r");
    } finally {
      setSending(false);
    }
  };

  const toggleFit = () => {
    localStorage.setItem(FIT_KEY, fitWidth ? "0" : "1");
    setFitWidth(!fitWidth);
  };

  const switchView = () => {
    const next: PhoneView = chat ? "terminal" : "chat";
    setView(next);
  };

  const fitToScreen = () => {
    const el = document.querySelector(".m-term");
    const t = terminals.get(id);
    if (!el || !t) return;
    const cell = (t.element?.querySelector(".xterm-screen")?.clientWidth ?? 0) / t.cols;
    const ratio = cell / (t.options.fontSize ?? READABLE_FONT) || 0.6;
    const cols = Math.max(30, Math.floor((el.clientWidth - 8) / (READABLE_FONT * ratio)));
    const rows = Math.max(10, Math.floor(el.clientHeight / (READABLE_FONT * 1.15 * 1.02)));
    request({ method: "resize", params: { session: id, cols, rows } }).catch((e) => toast(String(e)));
  };

  const menu = (e: React.MouseEvent) =>
    openContextMenu(e, [
      { label: "Files and changes", run: () => setLayer("files") },
      ...(chat
        ? []
        : [
            { label: "Select text", hint: "to copy it", run: () => setLayer("text") },
            { label: "Fit the session to this screen", hint: "the computer gets it back on focus", run: fitToScreen },
          ]),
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
        {info.agent === "claude" && (
          <button
            className="m-icon"
            aria-label={chat ? "Show the terminal" : "Show the conversation"}
            title={chat ? "Show the terminal" : "Show the conversation"}
            onClick={switchView}
          >
            {chat ? <SquareTerminal size={19} /> : <MessagesSquare size={19} />}
          </button>
        )}
        {!chat && (
          <button
            className="m-icon"
            aria-label={fitWidth ? "Larger text" : "Whole width"}
            title={fitWidth ? "Larger text (scrolls sideways)" : "Show the whole width"}
            onClick={toggleFit}
          >
            {fitWidth ? <ZoomIn size={19} /> : <ZoomOut size={19} />}
          </button>
        )}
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

      {chat && <MobileChat id={id} />}
      <MobileTerminal
        id={id}
        fitWidth={fitWidth}
        hidden={chat}
        onScreen={(t) => setChoices(useApp.getState().sessions[id]?.status === "waiting" ? promptChoices(t) : [])}
      />

      {!exited && (
        <div className="m-controls">
          {waiting && chat && info.detail && choices.length === 0 && <div className="m-waiting">{info.detail}</div>}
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
          {pictures.length > 0 && (
            <div className="m-pictures">
              {pictures.map((p) => (
                <div key={p.key} className={`m-picture ${p.status}`} title={p.error}>
                  <img src={p.url} alt="" />
                  {p.status === "sending" && <LoaderCircle size={18} className="spin" />}
                  {p.status === "error" && <span className="m-picture-error">Not sent</span>}
                  <button aria-label="Remove the picture" onClick={() => removePicture(p.key)}>
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <form
            className="m-input"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <button
              type="button"
              className="m-attach"
              aria-label="Add a picture"
              title="Add a picture"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => picker.current?.click()}
            >
              <ImagePlus size={19} />
            </button>
            <input
              ref={picker}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                addPictures([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            <input
              ref={input}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => {
                const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
                if (files.length > 0) {
                  e.preventDefault();
                  addPictures(files);
                }
              }}
              placeholder={info.agent === "custom" ? "Command" : `Message ${AGENT_LABEL[info.agent]}`}
              enterKeyHint="send"
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
            />
            <button
              className="primary"
              type="submit"
              aria-label="Send"
              disabled={uploading || sending}
              title={uploading ? "Sending the pictures…" : undefined}
              onPointerDown={(e) => e.preventDefault()}
            >
              <SendHorizontal size={18} />
            </button>
          </form>
        </div>
      )}

      {layer === "files" && (
        <MobileFiles
          info={info}
          onClose={() => setLayer(null)}
          onMention={(mention) => setText((t) => (t && !t.endsWith(" ") ? `${t} ` : t) + mention)}
        />
      )}
      {layer === "text" && <SelectText id={id} onClose={() => setLayer(null)} />}
    </div>
  );
}

/** The terminal's text in a plain page, where the phone's own selection works. */
function SelectText({ id, onClose }: { id: SessionId; onClose: () => void }) {
  const close = useBackLayer("text", onClose);
  const [text] = useState(() => {
    const t = terminals.get(id);
    return t ? terminalText(t) : "";
  });
  const page = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    const el = page.current?.parentElement;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  const copyAll = () =>
    copyText(text)
      .then(() => useApp.setState({ toast: "Copied" }))
      .catch((e) => useApp.setState({ toast: String(e) }));
  return (
    <div className="m-app m-layer">
      <header className="m-header">
        <button className="m-icon" aria-label="Back" onClick={close}>
          <ChevronLeft size={22} />
        </button>
        <div className="m-head-text">
          <span className="m-head-name">Select text</span>
          <span className="m-head-state">Touch and hold to select</span>
        </div>
        <button className="m-icon" aria-label="Copy all" title="Copy all" onClick={copyAll}>
          <Copy size={18} />
        </button>
      </header>
      <main className="m-code-scroll">
        <pre className="m-select-text" ref={page}>
          {text}
        </pre>
      </main>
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

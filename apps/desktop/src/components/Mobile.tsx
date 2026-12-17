import type { Terminal } from "@xterm/xterm";
import {
  Bell,
  ChevronLeft,
  Keyboard,
  Copy,
  ExternalLink,
  FolderGit2,
  FolderOpen,
  Globe,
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
import { closeSession, launch, openContextMenu, openPort, restartSession } from "../actions";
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
import { disablePush, enablePush, pushState, testPush, type PushState } from "../web/push";
import { ConfirmDialog } from "./ConfirmDialog";
import { Toast } from "./Toast";
import { ContextMenu } from "./ContextMenu";
import { Conversations } from "./Conversations";
import { HistoryDialog } from "./HistoryDialog";
import { MobileChat } from "./MobileChat";
import { FileView, MobileFiles, resolveFile, useBackLayer } from "./MobileFiles";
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

/**
 * Keeps the app over the part of the screen that is visible. When the keyboard
 * opens, iOS shrinks the visible area and also shifts it down the page to bring
 * the field into view (again as you type): the app follows both (`--m-vtop`,
 * `--m-vh`), else it would end up above the visible area, its input bar off the
 * top of the screen. The status bar is opaque (index.html), so without the
 * keyboard the visible area is the whole screen.
 */
function useViewportHeight() {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    const set = () => {
      root.style.setProperty("--m-vh", `${Math.round(vv?.height ?? window.innerHeight)}px`);
      root.style.setProperty("--m-vtop", `${Math.max(0, Math.round(vv?.offsetTop ?? 0))}px`);
      // Keyboard closed: nothing should stay scrolled.
      if ((vv?.offsetTop ?? 0) <= 0 && (window.scrollY !== 0 || window.scrollX !== 0)) window.scrollTo(0, 0);
    };
    set();
    vv?.addEventListener("resize", set);
    vv?.addEventListener("scroll", set);
    window.addEventListener("resize", set);
    window.addEventListener("focusout", set);
    return () => {
      vv?.removeEventListener("resize", set);
      vv?.removeEventListener("scroll", set);
      window.removeEventListener("resize", set);
      window.removeEventListener("focusout", set);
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
const NUDGE_KEY = "agentshub.notificationsNudge";

/** Notifications on this device: their state, and what turning them on or off does. */
function usePush() {
  const [state, setState] = useState<PushState | null>(null);
  useEffect(() => {
    pushState()
      .then(setState)
      .catch(() => setState("unsupported"));
  }, []);
  // Long enough to read an error from the push service.
  const toast = (text: string) => useApp.setState({ toast: { text, action: { label: "OK", run: () => {} } } });
  const failed = (e: unknown) => toast(String(e).replace(/^Error: /, ""));
  const test = () =>
    testPush()
      .then(() => useApp.setState({ toast: "Test notification sent: it should show up in a few seconds" }))
      .catch(failed);
  const turnOn = () => {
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
      toast(
        IOS
          ? "Notifications are off for AgentsHub: turn them on in the iPhone's Settings → Notifications → AgentsHub."
          : "Notifications are blocked for this site: allow them in the browser's settings.",
      );
    } else {
      enablePush()
        .then(() => {
          setState("on");
          localStorage.setItem(NUDGE_KEY, "done");
          return test();
        })
        .catch((e) => {
          failed(e);
          pushState().then(setState).catch(() => {});
        });
    }
  };
  const turnOff = () =>
    disablePush()
      .then(() => (setState("off"), useApp.setState({ toast: "Notifications off on this device" })))
      .catch(failed);
  return { state, turnOn, turnOff, test };
}

const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent);

function notificationItems(push: ReturnType<typeof usePush>): MenuItem[] {
  if (push.state === null || push.state === "unsupported") return [];
  if (push.state !== "on") return [{ label: "Turn on notifications", run: push.turnOn }];
  return [
    { label: "Send a test notification", run: push.test },
    { label: "Turn off notifications", run: push.turnOff },
  ];
}

/** On the list, until notifications are on (or the user says no): what they bring, and the button. */
function NotificationsNudge({ push }: { push: ReturnType<typeof usePush> }) {
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(NUDGE_KEY) !== null);
  if (dismissed || push.state === null || push.state === "on" || push.state === "unsupported") return null;
  return (
    <div className="m-nudge">
      <Bell size={18} />
      <span className="m-nudge-text">
        <span className="strong">Get notified</span>
        <span className="muted small">when a session needs you, even with the app closed</span>
      </span>
      <button className="primary" onClick={push.turnOn}>
        Turn on
      </button>
      <button
        className="m-icon"
        aria-label="Not now"
        onClick={() => {
          localStorage.setItem(NUDGE_KEY, "dismissed");
          setDismissed(true);
        }}
      >
        <X size={16} />
      </button>
    </div>
  );
}

function ListScreen({ onNew }: { onNew: () => void }) {
  const push = usePush();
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
      ...notificationItems(push),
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
        <NotificationsNudge push={push} />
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
          {info.status !== "exited" && info.ports?.map((port) => <span key={port}>:{port}</span>)}
        </span>
      </span>
    </button>
  );
}

/** Keys a phone keyboard lacks, as the terminal sends them. */
const CHAT_KEYS_KEY = "agentshub.chatKeys";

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

/** Types a message into a session, then Enter. The computer does it, each part
 *  apart: sent from here, the network could bring text and Enter together, and the
 *  agent would take Enter as part of a paste (the message then waits, unsent). */
async function typeAndEnter(id: SessionId, text: string, pastes: string[]) {
  const reply = await request({ method: "submit", params: { session: id, text, pastes } });
  if (reply.kind !== "error") return;
  if (!reply.message.includes("does not support")) throw new Error(reply.message);
  // An older daemon: from here, apart as well as can be.
  if (text) {
    await sendInput(id, text);
    await wait(40);
  }
  for (const paste of pastes) {
    await sendInput(id, paste);
    await wait(350);
  }
  await sendInput(id, "\r");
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
  const [layer, setLayer] = useState<"files" | "text" | { file: string } | null>(null);
  // The keys row, in the conversation view: folded unless asked for (more room for messages).
  const [chatKeys, setChatKeys] = useState(() => localStorage.getItem(CHAT_KEYS_KEY) === "1");
  const [sending, setSending] = useState(false);
  const [opening, setOpening] = useState<number | null>(null);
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
    // Each picture as a paste of its path (claude shows it as [Image #1]).
    const bracketed = terminals.get(id)?.modes.bracketedPasteMode ?? false;
    const pastes = ready.map((p) => asPaste(pictureReference(info, p.path!), bracketed));
    setText("");
    setSending(true);
    try {
      await typeAndEnter(id, ready.length > 0 && message && !message.endsWith(" ") ? `${message} ` : message, pastes);
      if (ready.length > 0) {
        pictures.forEach((p) => URL.revokeObjectURL(p.url));
        setPictures([]);
      }
    } catch (e) {
      setText(message);
      toast(String(e).replace(/^Error: /, ""));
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

      {!exited && (info.ports ?? []).length > 0 && (
        <div className="m-ports">
          <Globe size={14} />
          {(info.ports ?? []).map((port) => (
            <button
              key={port}
              title={`Open localhost:${port} in the browser`}
              disabled={opening === port}
              onClick={() => (setOpening(port), void openPort(port).finally(() => setOpening(null)))}
            >
              localhost:{port}
              {opening === port ? <LoaderCircle size={12} className="spin" /> : <ExternalLink size={12} />}
            </button>
          ))}
        </div>
      )}

      {chat && <MobileChat id={id} onOpenFile={(path) => setLayer({ file: resolveFile(info.cwd, path) })} />}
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
          {(!chat || chatKeys) && (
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
          )}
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
            {chat && (
              <button
                type="button"
                className={`m-attach${chatKeys ? " on" : ""}`}
                aria-label={chatKeys ? "Hide the keys" : "Show the keys (Esc, Tab, arrows…)"}
                aria-pressed={chatKeys}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => {
                  localStorage.setItem(CHAT_KEYS_KEY, chatKeys ? "0" : "1");
                  setChatKeys(!chatKeys);
                }}
              >
                <Keyboard size={19} />
              </button>
            )}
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
      {typeof layer === "object" && layer !== null && (
        <FileView
          info={info}
          path={layer.file}
          changed={(info.touched_files ?? []).includes(layer.file)}
          onClose={() => setLayer(null)}
        />
      )}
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

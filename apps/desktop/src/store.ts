import { applyTheme, themeById } from "./themes";
import { create } from "zustand";
import { listProfiles, listSessions, request, setVisibleSessions } from "./daemon";
import {
  findTab,
  leaves,
  newTab,
  placeSession,
  removeSession,
  sanitize,
  setFocus,
  sync,
  type Placement,
  type Tab,
} from "./layout";
import type { BridgeEvent, Profile, SessionId, SessionInfo } from "./protocol";

export type Connection = "connecting" | "connected" | "disconnected" | "outdated";

export interface ConfirmRequest {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
}

/** How the launcher opens: folder, profile, and where the new session goes. */
export interface LauncherPreset {
  cwd?: string;
  profile?: string | null;
  placement?: Placement;
}

interface AppState {
  connection: Connection;
  daemonVersion: string | null;
  connectionError: string | null;
  /** A short message shown at the bottom for a few seconds. */
  toast: string | null;
  /** Bumped on every (re)connection: terminals re-attach when it changes. */
  epoch: number;
  sessions: Record<SessionId, SessionInfo>;
  /** Tabs, each a tree of panes. */
  tabs: Tab[];
  /** The pane with the keyboard; its tab is the visible one. */
  active: SessionId | null;
  /** Sessions closed from the UI: removed from the daemon once they have exited. */
  closing: SessionId[];
  /** Launch profiles, as stored by the daemon. */
  profiles: Profile[];
  profilesError: string | null;
  launcherOpen: boolean;
  launcherPreset: LauncherPreset | null;
  profilesOpen: boolean;
  worktreesOpen: boolean;
  /** Worktrees waiting for a keep / merge / delete decision; the first one is shown. */
  worktreeQueue: string[];
  settingsOpen: boolean;
  paletteOpen: boolean;
  /** "Open an existing conversation" dialog. */
  conversationsOpen: boolean;
  shortcutsOpen: boolean;
  /** Session whose activity log is shown. */
  historyFor: SessionId | null;
  /** Home (overview) instead of the terminals. */
  home: boolean;
  sidebarOpen: boolean;
  /** Color theme id (themes.ts). */
  theme: string;
  tabStyle: TabStyle;
  renaming: SessionId | null;
  confirm: ConfirmRequest | null;

  handleEvent(e: BridgeEvent): void;
  setSessions(list: SessionInfo[]): void;
  /** Gives `id` the keyboard, showing its tab. */
  activate(id: SessionId | null): void;
  /** Moves or adds a session in the layout. */
  place(id: SessionId, placement: Placement): void;
  set(partial: Partial<AppState>): void;
}

const LAYOUT_KEY = "agentshub.layout";
const SIDEBAR_KEY = "agentshub.sidebar";
const THEME_KEY = "agentshub.theme";
const TAB_STYLE_KEY = "agentshub.tabStyle";

export const TAB_STYLES = [
  { id: "classic", name: "Classic", description: "Browser-like tabs attached to the terminal" },
  { id: "pills", name: "Pills", description: "Rounded, floating" },
  { id: "underline", name: "Underline", description: "Flat, an accent line under the active one" },
  { id: "cards", name: "Cards", description: "Two lines: name and what the agent is doing" },
  { id: "segments", name: "Segments", description: "Equal widths across the bar" },
  { id: "wide", name: "Wide underline", description: "Underline, at equal widths across the bar" },
] as const;
export type TabStyle = (typeof TAB_STYLES)[number]["id"];
function loadTabStyle(): TabStyle {
  const v = localStorage.getItem(TAB_STYLE_KEY);
  return TAB_STYLES.find((t) => t.id === v)?.id ?? "classic";
}
const OLD_TABS_KEY = "agentshub.tabs";

function loadLayout(): { tabs: Tab[]; active: SessionId | null } {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null");
    if (saved) return { tabs: sanitize(saved.tabs), active: typeof saved.active === "string" ? saved.active : null };
    // Before split panes: a flat list of tabs.
    const old = JSON.parse(localStorage.getItem(OLD_TABS_KEY) ?? "{}");
    const order: unknown[] = Array.isArray(old.order) ? old.order : [];
    const ids = [...new Set(order.filter((id): id is string => typeof id === "string"))];
    return { tabs: ids.map((id) => newTab(id)), active: typeof old.active === "string" ? old.active : null };
  } catch {
    return { tabs: [], active: null };
  }
}

/** A dialog or inline editor has the keyboard. */
export function overlayOpen(s: AppState): boolean {
  return (
    s.launcherOpen ||
    s.profilesOpen ||
    s.settingsOpen ||
    s.worktreesOpen ||
    s.conversationsOpen ||
    s.shortcutsOpen ||
    s.historyFor !== null ||
    s.worktreeQueue.length > 0 ||
    s.paletteOpen ||
    s.confirm !== null ||
    s.renaming !== null
  );
}

export function activeTab(s: Pick<AppState, "tabs" | "active">): Tab | undefined {
  return s.active ? findTab(s.tabs, s.active) : undefined;
}

/** Sessions on screen: the active tab's panes (only the focused one when zoomed). */
export function visibleSessions(s: Pick<AppState, "tabs" | "active" | "home">): SessionId[] {
  if (s.home) return [];
  const tab = activeTab(s);
  if (!tab) return [];
  return tab.zoomed ? [tab.focus] : leaves(tab.root);
}

const saved = loadLayout();

export const useApp = create<AppState>((set, get) => ({
  connection: "connecting",
  daemonVersion: null,
  connectionError: null,
  toast: null,
  epoch: 0,
  sessions: {},
  tabs: saved.tabs,
  active: saved.active,
  closing: [],
  profiles: [],
  profilesError: null,
  launcherOpen: false,
  launcherPreset: null,
  profilesOpen: false,
  worktreesOpen: false,
  worktreeQueue: [],
  settingsOpen: false,
  paletteOpen: false,
  conversationsOpen: false,
  shortcutsOpen: false,
  historyFor: null,
  home: saved.active === null,
  sidebarOpen: localStorage.getItem(SIDEBAR_KEY) !== "0",
  theme: themeById(localStorage.getItem(THEME_KEY)).id,
  tabStyle: loadTabStyle(),
  renaming: null,
  confirm: null,

  set: (partial) => set(partial),

  handleEvent(e) {
    switch (e.kind) {
      case "daemon_connected":
        set((s) => ({ connection: "connected", daemonVersion: e.version, connectionError: null, epoch: s.epoch + 1 }));
        listSessions().then(get().setSessions).catch(() => {});
        listProfiles()
          .then((profiles) => set({ profiles, profilesError: null }))
          .catch((err) => set({ profilesError: String(err) }));
        break;
      case "daemon_disconnected":
        set({ connection: "disconnected" });
        break;
      case "daemon_error":
        set({ connection: "disconnected", connectionError: e.message });
        break;
      case "daemon_outdated":
        set({ connection: "outdated", connectionError: e.message });
        break;
      case "sessions":
        get().setSessions(e.sessions);
        break;
      case "session_updated": {
        const info = e.session;
        set((s) => ({
          sessions: { ...s.sessions, [info.id]: info },
          tabs: findTab(s.tabs, info.id) ? s.tabs : [...s.tabs, newTab(info.id)],
          active: s.active ?? info.id,
        }));
        if (info.status === "exited" && get().closing.includes(info.id)) {
          request({ method: "remove", params: { session: info.id } }).catch(() => {});
        }
        break;
      }
      case "session_removed": {
        const { tabs, active, sessions, closing } = get();
        const tab = findTab(tabs, e.id);
        const index = tab ? tabs.indexOf(tab) : -1;
        const nextTabs = removeSession(tabs, e.id);
        let nextActive = active;
        if (active === e.id) {
          // Next pane of the same tab, else the tab now at the same place.
          const same = tab && nextTabs.find((t) => t.id === tab.id);
          nextActive = same?.focus ?? nextTabs[Math.min(index, nextTabs.length - 1)]?.focus ?? null;
        }
        const rest = { ...sessions };
        delete rest[e.id];
        set({
          sessions: rest,
          tabs: nextTabs,
          closing: closing.filter((id) => id !== e.id),
          active: nextActive,
        });
        break;
      }
      case "output_reset":
        break; // handled by the terminal sink
      case "activate_session":
        if (e.id in get().sessions) get().activate(e.id);
        break;
    }
  },

  setSessions(list) {
    const sessions = Object.fromEntries(list.map((s) => [s.id, s]));
    const ids = [...list].sort((a, b) => a.created_at_ms - b.created_at_ms).map((s) => s.id);
    const tabs = sync(get().tabs, ids);
    const active = get().active;
    set({ sessions, tabs, active: active && active in sessions ? active : (tabs[0]?.focus ?? null) });
  },

  activate(id) {
    set((s) => ({ active: id, tabs: id ? setFocus(s.tabs, id) : s.tabs, home: id === null ? s.home : false }));
  },

  place(id, placement) {
    set((s) => ({ tabs: placeSession(s.tabs, id, placement) }));
  },
}));

// Persist the layout; tell the bridge what is on screen (no notifications for it
// while the window has focus).
let lastVisible = "";
useApp.subscribe((s, prev) => {
  if (s.tabs !== prev.tabs || s.active !== prev.active) {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ tabs: s.tabs, active: s.active }));
  }
  if (s.sidebarOpen !== prev.sidebarOpen) localStorage.setItem(SIDEBAR_KEY, s.sidebarOpen ? "1" : "0");
  if (s.tabStyle !== prev.tabStyle) localStorage.setItem(TAB_STYLE_KEY, s.tabStyle);
  if (s.theme !== prev.theme) {
    localStorage.setItem(THEME_KEY, s.theme);
    applyTheme(s.theme);
  }
  const visible = visibleSessions(s);
  const key = visible.join(",");
  if (key !== lastVisible || s.epoch !== prev.epoch) {
    lastVisible = key;
    setVisibleSessions(visible).catch(() => {});
  }
});

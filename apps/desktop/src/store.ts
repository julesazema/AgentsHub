import { create } from "zustand";
import { listProfiles, listSessions, request, setActiveSession } from "./daemon";
import type { BridgeEvent, Profile, SessionId, SessionInfo } from "./protocol";

export type Connection = "connecting" | "connected" | "disconnected" | "outdated";

export interface ConfirmRequest {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
}

interface AppState {
  connection: Connection;
  daemonVersion: string | null;
  connectionError: string | null;
  /** Bumped on every (re)connection: terminals re-attach when it changes. */
  epoch: number;
  sessions: Record<SessionId, SessionInfo>;
  /** Tab order. */
  order: SessionId[];
  active: SessionId | null;
  /** Sessions closed from the UI: removed from the daemon once they have exited. */
  closing: SessionId[];
  /** Launch profiles, as stored by the daemon. */
  profiles: Profile[];
  profilesError: string | null;
  launcherOpen: boolean;
  /** Folder the launcher opens with (e.g. "new session in this worktree"). */
  launcherCwd: string | null;
  profilesOpen: boolean;
  worktreesOpen: boolean;
  /** Worktree whose close dialog (keep / merge / delete) is open. */
  worktreeDialog: string | null;
  settingsOpen: boolean;
  paletteOpen: boolean;
  renaming: SessionId | null;
  confirm: ConfirmRequest | null;

  handleEvent(e: BridgeEvent): void;
  setSessions(list: SessionInfo[]): void;
  activate(id: SessionId | null): void;
  set(partial: Partial<AppState>): void;
}

const TABS_KEY = "agentshub.tabs";

/** A dialog or inline editor has the keyboard. */
export function overlayOpen(s: AppState): boolean {
  return (
    s.launcherOpen ||
    s.profilesOpen ||
    s.settingsOpen ||
    s.worktreesOpen ||
    s.worktreeDialog !== null ||
    s.paletteOpen ||
    s.confirm !== null ||
    s.renaming !== null
  );
}

function loadTabs(): { order: SessionId[]; active: SessionId | null } {
  try {
    const saved = JSON.parse(localStorage.getItem(TABS_KEY) ?? "{}");
    return { order: Array.isArray(saved.order) ? saved.order : [], active: saved.active ?? null };
  } catch {
    return { order: [], active: null };
  }
}

const saved = loadTabs();

export const useApp = create<AppState>((set, get) => ({
  connection: "connecting",
  daemonVersion: null,
  connectionError: null,
  epoch: 0,
  sessions: {},
  order: saved.order,
  active: saved.active,
  closing: [],
  profiles: [],
  profilesError: null,
  launcherOpen: false,
  launcherCwd: null,
  profilesOpen: false,
  worktreesOpen: false,
  worktreeDialog: null,
  settingsOpen: false,
  paletteOpen: false,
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
          order: s.order.includes(info.id) ? s.order : [...s.order, info.id],
          active: s.active ?? info.id,
        }));
        if (info.status === "exited" && get().closing.includes(info.id)) {
          request({ method: "remove", params: { session: info.id } }).catch(() => {});
        }
        break;
      }
      case "session_removed": {
        const { order, active, sessions, closing } = get();
        const index = order.indexOf(e.id);
        const nextOrder = order.filter((id) => id !== e.id);
        const rest = { ...sessions };
        delete rest[e.id];
        set({
          sessions: rest,
          order: nextOrder,
          closing: closing.filter((id) => id !== e.id),
          active: active === e.id ? (nextOrder[Math.min(index, nextOrder.length - 1)] ?? null) : active,
        });
        break;
      }
      case "output_reset":
        break; // handled by the terminal sink
      case "activate_session":
        if (e.id in get().sessions) set({ active: e.id });
        break;
    }
  },

  setSessions(list) {
    const sessions = Object.fromEntries(list.map((s) => [s.id, s]));
    const known = get().order.filter((id) => id in sessions);
    const added = list
      .filter((s) => !known.includes(s.id))
      .sort((a, b) => a.created_at_ms - b.created_at_ms)
      .map((s) => s.id);
    const order = [...known, ...added];
    const active = get().active;
    set({ sessions, order, active: active && active in sessions ? active : (order[0] ?? null) });
  },

  activate(id) {
    set({ active: id });
  },
}));

// Persist tab order and selection; tell the bridge which tab is in view (no
// notifications for it while the window has focus).
useApp.subscribe((s, prev) => {
  if (s.order !== prev.order || s.active !== prev.active) {
    localStorage.setItem(TABS_KEY, JSON.stringify({ order: s.order, active: s.active }));
  }
  if (s.active !== prev.active || s.epoch !== prev.epoch) {
    setActiveSession(s.active).catch(() => {});
  }
});

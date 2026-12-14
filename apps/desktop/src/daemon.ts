// Talks to agentshubd through the Tauri bridge.

import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AgentUsage,
  AgentKind,
  AppSettings,
  Conversation,
  DirEntry,
  FileChange,
  HistoryEvent,
  BridgeEvent,
  LaunchSpec,
  Profile,
  RecentDir,
  RepoInfo,
  Reply,
  Request,
  SessionId,
  SessionInfo,
  ShellSetting,
  WorktreeAction,
  WorktreeInfo,
} from "./protocol";

export interface OutputSink {
  data(bytes: Uint8Array): void;
  /** The daemon is about to replay the scrollback: clear the terminal. */
  reset(): void;
}

const sinks = new Map<SessionId, OutputSink>();
const listeners = new Set<(e: BridgeEvent) => void>();

function uuidFromBytes(b: Uint8Array): string {
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function toBytes(msg: unknown): Uint8Array | null {
  if (msg instanceof ArrayBuffer) return new Uint8Array(msg);
  if (msg instanceof Uint8Array) return msg;
  if (Array.isArray(msg)) return Uint8Array.from(msg as number[]);
  return null;
}

export async function connectBridge(): Promise<void> {
  const channel = new Channel<unknown>();
  channel.onmessage = (msg) => {
    const bytes = toBytes(msg);
    if (bytes) {
      if (bytes.length < 16) return;
      sinks.get(uuidFromBytes(bytes.subarray(0, 16)))?.data(bytes.subarray(16));
      return;
    }
    const event = msg as BridgeEvent;
    if (event.kind === "output_reset") sinks.get(event.session)?.reset();
    listeners.forEach((l) => l(event));
  };
  await invoke("subscribe", { channel });
}

export function onBridgeEvent(listener: (e: BridgeEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** One sink per session: the terminal showing it. */
export function setOutputSink(id: SessionId, sink: OutputSink): () => void {
  sinks.set(id, sink);
  return () => {
    if (sinks.get(id) === sink) sinks.delete(id);
  };
}

export function request(req: Request): Promise<Reply> {
  return invoke<Reply>("daemon_request", { request: req });
}

export function sendInput(session: SessionId, data: string): Promise<void> {
  return invoke("send_input", { session, data });
}

export async function listSessions(): Promise<SessionInfo[]> {
  const reply = await request({ method: "list_sessions" });
  return reply.kind === "sessions" ? reply.sessions : [];
}

export async function createSession(spec: LaunchSpec): Promise<SessionInfo> {
  const reply = await request({ method: "create", params: { spec } });
  if (reply.kind !== "session") throw new Error("unexpected reply to create");
  return reply.session;
}

export async function listProfiles(): Promise<Profile[]> {
  const reply = await request({ method: "list_profiles" });
  return reply.kind === "profiles" ? reply.profiles : [];
}

/** Saves all profiles; returns them as the daemon stored them (normalized). */
export async function saveProfiles(profiles: Profile[]): Promise<Profile[]> {
  const reply = await request({ method: "save_profiles", params: { profiles } });
  if (reply.kind !== "profiles") throw new Error("unexpected reply to save_profiles");
  return reply.profiles;
}

/** Each installed agent's tokens and plan limits. Throws with a daemon too old to know. */
export async function usage(): Promise<AgentUsage[]> {
  const reply = await request({ method: "usage" });
  if (reply.kind === "error") throw new Error(reply.message);
  return reply.kind === "usage" ? reply.agents : [];
}

export async function recentDirs(): Promise<RecentDir[]> {
  const reply = await request({ method: "recent_dirs" });
  return reply.kind === "dirs" ? reply.dirs : [];
}

/** Stops the running daemon and its sessions; the bridge then starts the current one. */
export function restartDaemon(): Promise<void> {
  return invoke("restart_daemon");
}

/** Sessions on screen: no notifications for them while the window has focus. */
export function setVisibleSessions(sessions: SessionId[]): Promise<void> {
  return invoke("set_visible_sessions", { sessions });
}

export function getSettings(): Promise<AppSettings> {
  return invoke<AppSettings>("get_settings");
}

export function setSettings(settings: AppSettings): Promise<AppSettings> {
  return invoke<AppSettings>("set_settings", { settings });
}

/** Queries (enable = null), installs or removes the agy status hook. */
export async function agyHooks(enable: boolean | null): Promise<{ installed: boolean; path: string }> {
  const reply = await request({ method: "agy_hooks", params: { enable } });
  if (reply.kind !== "integration") throw new Error("unexpected reply to agy_hooks");
  return { installed: reply.installed, path: reply.path };
}

/** Queries (set = null) or chooses the shell of shell sessions ("" for the login shell). */
export async function shellSetting(set: string | null): Promise<ShellSetting> {
  const reply = await request({ method: "shell", params: { set } });
  if (reply.kind !== "shell") throw new Error("unexpected reply to shell");
  return { chosen: reply.chosen, login: reply.login, available: reply.available };
}

/** The git repository around `path`, or null. */
export async function repoInfo(path: string): Promise<RepoInfo | null> {
  const reply = await request({ method: "repo_info", params: { path } });
  if (reply.kind !== "repo") throw new Error("unexpected reply to repo_info");
  return reply.repo;
}

export async function listWorktrees(): Promise<WorktreeInfo[]> {
  const reply = await request({ method: "list_worktrees" });
  if (reply.kind !== "worktrees") throw new Error("unexpected reply to list_worktrees");
  return reply.worktrees;
}

export async function worktreeAction(
  path: string,
  action: WorktreeAction,
): Promise<{ worktree: WorktreeInfo | null; message: string }> {
  const reply = await request({ method: "worktree", params: { path, ...action } });
  if (reply.kind !== "worktree") throw new Error("unexpected reply to worktree");
  return { worktree: reply.worktree, message: reply.message };
}

export async function sessionHistory(session: SessionId): Promise<HistoryEvent[]> {
  const reply = await request({ method: "history", params: { session } });
  if (reply.kind !== "history") throw new Error("unexpected reply to history");
  return reply.events;
}

export async function listConversations(
  opts: { agent?: AgentKind | null; cwd?: string | null; limit?: number } = {},
): Promise<Conversation[]> {
  const reply = await request({ method: "list_conversations", params: opts });
  if (reply.kind !== "conversations") throw new Error("unexpected reply to list_conversations");
  return reply.conversations;
}

/** A folder's entries, folders first. */
export async function listDir(path: string): Promise<{ entries: DirEntry[]; truncated: boolean }> {
  const reply = await request({ method: "list_dir", params: { path } });
  if (reply.kind !== "dir") throw new Error("unexpected reply to list_dir");
  return { entries: reply.entries, truncated: reply.truncated };
}

/** Uncommitted changes of the repository containing `path` (root null outside one). */
export async function gitChanges(path: string): Promise<{ root: string | null; changes: FileChange[] }> {
  const reply = await request({ method: "git_changes", params: { path } });
  if (reply.kind !== "git_changes") throw new Error("unexpected reply to git_changes");
  return { root: reply.root, changes: reply.changes };
}

/** Opens a file with the editor setting, else the desktop's default app. */
export function openFile(path: string): Promise<void> {
  return invoke("open_file", { path });
}

/** Shows a file selected in the file manager. */
export function revealFile(path: string): Promise<void> {
  return invoke("reveal_file", { path });
}

/** Shows a folder in the file manager. */
export function openUrl(url: string): Promise<void> {
  return invoke("open_url", { url });
}

export function openFolder(path: string): Promise<void> {
  return invoke("open_folder", { path });
}

// How sessions are described in the sidebar, the home page and the status bar.

import { duration } from "./format";
import { allSessions, leaves, type Tab } from "./layout";
import { sortByOrder } from "./projectOrder";
import type { SessionInfo } from "./protocol";

/** One line: what the session is doing now. */
export function stateLine(info: SessionInfo, now: number): string {
  switch (info.status) {
    case "waiting":
      return info.detail ?? "Waiting for you";
    case "working": {
      const what = info.activity ?? (info.turn_started_ms ? "Thinking…" : "Working");
      return info.turn_started_ms ? `${what} · ${duration(now - info.turn_started_ms)}` : what;
    }
    case "idle": {
      const base = info.attention ? "Finished — your turn" : "Idle";
      return info.last_turn_ms ? `${base} · last turn ${duration(info.last_turn_ms)}` : base;
    }
    case "starting":
      return "Starting…";
    case "exited":
      if (info.interrupted) return "Stopped by a restart";
      return info.exit_code === null ? "Exited" : `Exited (code ${info.exit_code})`;
  }
}

/** Needs the user: waiting first, then finished turns not seen yet. */
export function needsYou(info: SessionInfo): boolean {
  return info.status === "waiting" || info.attention;
}

export interface ProjectGroup {
  /** Repository main folder, or the session folder. */
  path: string;
  sessions: SessionInfo[];
}

/** The project a session belongs to: its repository's main folder, else its folder. */
export function projectOf(info: SessionInfo): string {
  return info.project ?? info.spec.cwd ?? info.cwd;
}

/** A tab belongs to the project of its first pane (null until its sessions are known). */
export function tabProject(tab: Tab, sessions: Record<string, SessionInfo>): string | null {
  for (const id of leaves(tab.root)) {
    if (sessions[id]) return projectOf(sessions[id]);
  }
  return null;
}

/** Sessions grouped by project: projects in `order` (the store's projectOrder), sessions in tab order. */
export function byProject(tabs: Tab[], sessions: Record<string, SessionInfo>, order: string[] = []): ProjectGroup[] {
  const groups = new Map<string, ProjectGroup>();
  for (const id of allSessions(tabs)) {
    const info = sessions[id];
    if (!info) continue;
    const path = projectOf(info);
    if (!groups.has(path)) groups.set(path, { path, sessions: [] });
    groups.get(path)!.sessions.push(info);
  }
  return sortByOrder([...groups.values()], order);
}

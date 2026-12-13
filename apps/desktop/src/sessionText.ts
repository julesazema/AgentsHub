// How sessions are described in the sidebar, the home page and the status bar.

import { duration } from "./format";
import { allSessions, type Tab } from "./layout";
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

/** Sessions grouped by project, in tab order. */
export function byProject(tabs: Tab[], sessions: Record<string, SessionInfo>): ProjectGroup[] {
  const groups = new Map<string, ProjectGroup>();
  for (const id of allSessions(tabs)) {
    const info = sessions[id];
    if (!info) continue;
    const path = info.project ?? info.spec.cwd ?? info.cwd;
    if (!groups.has(path)) groups.set(path, { path, sessions: [] });
    groups.get(path)!.sessions.push(info);
  }
  return [...groups.values()];
}

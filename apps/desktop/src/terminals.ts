import type { Terminal } from "@xterm/xterm";
import type { SessionId, SessionInfo } from "./protocol";

/** Live xterm instances by session, for focus and shortcuts. */
export const terminals = new Map<SessionId, Terminal>();

export function focusTerminal(id: SessionId | null) {
  if (id) terminals.get(id)?.focus();
}

/** Types `text` into a session's prompt, as a paste, and gives it the keyboard. */
export function pasteInto(id: SessionId, text: string) {
  const t = terminals.get(id);
  if (!t) return;
  t.paste(text);
  t.focus();
}

/** `path` relative to `dir` when inside it, else null. */
export function relativeTo(dir: string, path: string): string | null {
  const base = dir.endsWith("/") ? dir : dir + "/";
  if (path === dir) return ".";
  return path.startsWith(base) ? path.slice(base.length) : null;
}

function shellQuote(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * How a file is named in a session's prompt: an `@` mention for agents (relative to
 * the session's folder), a quoted path for shells. Ends with a space.
 */
export function mentionFor(info: Pick<SessionInfo, "agent" | "cwd">, path: string): string {
  const rel = relativeTo(info.cwd, path) ?? path;
  if (info.agent === "custom") return shellQuote(rel) + " ";
  return (/\s/.test(rel) ? `@"${rel}"` : `@${rel}`) + " ";
}

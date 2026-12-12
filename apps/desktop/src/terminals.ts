import type { Terminal } from "@xterm/xterm";
import type { SessionId } from "./protocol";

/** Live xterm instances by session, for focus and shortcuts. */
export const terminals = new Map<SessionId, Terminal>();

export function focusTerminal(id: SessionId | null) {
  if (id) terminals.get(id)?.focus();
}

import { useEffect, useState } from "react";
import { connectBridge, onBridgeEvent, request } from "./daemon";
import { useApp } from "./store";

/** Connects to the daemon and keeps the store in step with it. */
export function useDaemon() {
  useEffect(() => {
    const off = onBridgeEvent((e) => useApp.getState().handleEvent(e));
    connectBridge().catch((e) => useApp.setState({ connection: "disconnected", connectionError: String(e) }));
    return off;
  }, []);
  useAttentionAck();
}

/** Clears the attention flag of the session the user is looking at. */
function useAttentionAck() {
  // Under the home page no session is in view.
  const active = useApp((s) => (s.home ? null : s.active));
  const attention = useApp((s) => (s.active && !s.home ? (s.sessions[s.active]?.attention ?? false) : false));
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    window.addEventListener("focus", on);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("focus", on);
      window.removeEventListener("blur", off);
    };
  }, []);
  useEffect(() => {
    if (active && attention && focused) {
      request({ method: "ack", params: { session: active } }).catch(() => {});
    }
  }, [active, attention, focused]);
}

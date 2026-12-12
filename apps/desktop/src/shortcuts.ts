// App-wide shortcuts. They are handled in the capture phase, before xterm sees the
// key. Everything uses Ctrl+Shift, Alt+digit or F-keys, so plain Ctrl+C, Ctrl+R,
// Ctrl+J… still reach the agent.
//
// Letters match the produced character (layout-independent: Ctrl+Shift+W is the key
// labelled W on AZERTY too); digits match the physical key, since AZERTY needs Shift
// to type them.

import { useEffect } from "react";
import { closeSession, cycleTabs, goToTab, nextAttention } from "./actions";
import { useApp } from "./store";

function handle(e: KeyboardEvent): boolean {
  const s = useApp.getState();
  const modal = s.launcherOpen || s.profilesOpen || s.settingsOpen || s.paletteOpen || s.confirm !== null || s.renaming !== null;
  const key = e.key.toLowerCase();
  const ctrlShift = e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;

  if (ctrlShift && key === "p") {
    useApp.setState({ paletteOpen: !s.paletteOpen, launcherOpen: false, profilesOpen: false, settingsOpen: false });
    return true;
  }
  if (modal) return false;

  if (ctrlShift) {
    switch (key) {
      case "t":
        useApp.setState({ launcherOpen: true });
        return true;
      case "w":
        closeSession();
        return true;
      case "j":
        nextAttention();
        return true;
    }
  }
  if (e.ctrlKey && !e.altKey && (e.key === "Tab" || e.key === "PageDown" || e.key === "PageUp")) {
    cycleTabs(e.key === "PageUp" || (e.key === "Tab" && e.shiftKey) ? -1 : 1);
    return true;
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && /^Digit[1-9]$/.test(e.code)) {
    const n = Number(e.code.slice(5));
    goToTab(n === 9 ? s.order.length - 1 : n - 1);
    return true;
  }
  if (e.key === "F2" && !e.ctrlKey && !e.altKey && s.active) {
    useApp.setState({ renaming: s.active });
    return true;
  }
  return false;
}

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (handle(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}

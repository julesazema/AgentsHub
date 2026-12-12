import { useEffect, useState } from "react";
import { connectBridge, onBridgeEvent, request } from "./daemon";
import { useShortcuts } from "./shortcuts";
import { overlayOpen, useApp } from "./store";
import { focusTerminal } from "./terminals";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { Launcher } from "./components/Launcher";
import { Palette } from "./components/Palette";
import { ProfilesEditor } from "./components/ProfilesEditor";
import { Settings } from "./components/Settings";
import { WorktreeDialog, Worktrees } from "./components/Worktrees";
import { StatusBar } from "./components/StatusBar";
import { TabBar } from "./components/TabBar";
import { Workspace } from "./components/Workspace";

/** Clears the attention flag of the session the user is looking at. */
function useAttentionAck() {
  const active = useApp((s) => s.active);
  const attention = useApp((s) => (s.active ? (s.sessions[s.active]?.attention ?? false) : false));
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

export function App() {
  const active = useApp((s) => s.active);
  const launcherOpen = useApp((s) => s.launcherOpen);
  const profilesOpen = useApp((s) => s.profilesOpen);
  const settingsOpen = useApp((s) => s.settingsOpen);
  const worktreesOpen = useApp((s) => s.worktreesOpen);
  const worktreeDialog = useApp((s) => s.worktreeQueue[0] ?? null);
  const paletteOpen = useApp((s) => s.paletteOpen);
  const overlay = useApp(overlayOpen);

  useEffect(() => {
    const off = onBridgeEvent((e) => useApp.getState().handleEvent(e));
    connectBridge().catch((e) => useApp.setState({ connection: "disconnected", connectionError: String(e) }));
    return off;
  }, []);
  useShortcuts();
  useAttentionAck();

  // Give the keyboard back to the terminal when overlays close.
  useEffect(() => {
    if (!overlay) focusTerminal(active);
  }, [overlay, active]);


  return (
    <div className="app">
      <TabBar />
      <Workspace />
      <StatusBar />
      {launcherOpen && <Launcher />}
      {profilesOpen && <ProfilesEditor />}
      {settingsOpen && <Settings />}
      {worktreesOpen && <Worktrees />}
      {worktreeDialog && <WorktreeDialog key={worktreeDialog} path={worktreeDialog} />}
      {paletteOpen && <Palette />}
      <ConfirmDialog />
    </div>
  );
}

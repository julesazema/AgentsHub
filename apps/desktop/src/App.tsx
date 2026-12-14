import { useUpdateChecks } from "./updates";
import { useEffect, useState, type CSSProperties } from "react";
import { connectBridge, onBridgeEvent, request, setUnpairedHandler } from "./daemon";
import { Pairing } from "./components/Pairing";
import { IS_DESKTOP } from "./platform";
import { remoteToken } from "./web/remote";
import { useShortcuts } from "./shortcuts";
import { overlayOpen, useApp } from "./store";
import { focusTerminal } from "./terminals";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { ContextMenu } from "./components/ContextMenu";
import { Launcher } from "./components/Launcher";
import { Palette } from "./components/Palette";
import { ProfilesEditor } from "./components/ProfilesEditor";
import { Settings } from "./components/Settings";
import { WorktreeDialog, Worktrees } from "./components/Worktrees";
import { Conversations } from "./components/Conversations";
import { HistoryDialog } from "./components/HistoryDialog";
import { Home } from "./components/Home";
import { ShortcutsHelp } from "./components/ShortcutsHelp";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { TabBar } from "./components/TabBar";
import { Workspace } from "./components/Workspace";
import { FilesPanel } from "./components/FilesPanel";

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

/** In a browser, pairing comes first; then the app, as on the desktop. */
export function App() {
  const [paired, setPaired] = useState(() => IS_DESKTOP || remoteToken() !== null);
  useEffect(() => setUnpairedHandler(() => setPaired(false)), []);
  return paired ? <Hub /> : <Pairing onPaired={() => setPaired(true)} />;
}

function Hub() {
  const active = useApp((s) => s.active);
  const launcherOpen = useApp((s) => s.launcherOpen);
  const profilesOpen = useApp((s) => s.profilesOpen);
  const settingsOpen = useApp((s) => s.settingsOpen);
  const worktreesOpen = useApp((s) => s.worktreesOpen);
  const worktreeDialog = useApp((s) => s.worktreeQueue[0] ?? null);
  const paletteOpen = useApp((s) => s.paletteOpen);
  const conversationsOpen = useApp((s) => s.conversationsOpen);
  const shortcutsOpen = useApp((s) => s.shortcutsOpen);
  const historyFor = useApp((s) => s.historyFor);
  const toast = useApp((s) => s.toast);
  const sidebarOpen = useApp((s) => s.sidebarOpen);
  const showHome = useApp((s) => s.home || s.tabs.length === 0);
  const showFiles = useApp((s) => s.filesOpen && !s.home && s.tabs.length > 0 && s.active !== null);
  const filesWidth = useApp((s) => s.filesWidth);
  const overlay = useApp(overlayOpen);

  useEffect(() => {
    const off = onBridgeEvent((e) => useApp.getState().handleEvent(e));
    connectBridge().catch((e) => useApp.setState({ connection: "disconnected", connectionError: String(e) }));
    return off;
  }, []);
  useShortcuts();
  useAttentionAck();
  useUpdateChecks();

  // Give the keyboard back to the terminal when overlays close.
  useEffect(() => {
    if (!overlay && !showHome) focusTerminal(active);
  }, [overlay, active, showHome]);


  return (
    <div className={`app${sidebarOpen ? " with-sidebar" : ""}`}>
      {sidebarOpen && <Sidebar />}
      <div className="main">
        <TabBar />
        <div className="main-body" style={{ "--files-w": showFiles ? `${filesWidth}px` : "0px" } as CSSProperties}>
          <Workspace hidden={showHome} />
          {showHome && <Home />}
          {showFiles && <FilesPanel />}
        </div>
        <StatusBar />
      </div>
      {launcherOpen && <Launcher />}
      {profilesOpen && <ProfilesEditor />}
      {settingsOpen && <Settings />}
      {worktreesOpen && <Worktrees />}
      {worktreeDialog && <WorktreeDialog key={worktreeDialog} path={worktreeDialog} />}
      {paletteOpen && <Palette />}
      {conversationsOpen && <Conversations />}
      {shortcutsOpen && <ShortcutsHelp />}
      {historyFor && <HistoryDialog session={historyFor} />}
      {toast && <div className="toast">{toast}</div>}
      <ContextMenu />
      <ConfirmDialog />
    </div>
  );
}

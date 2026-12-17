import { useUpdates } from "./updates";
import { useEffect, useState, type CSSProperties } from "react";
import { setUnpairedHandler } from "./daemon";
import { useDaemon } from "./useDaemon";
import { Pairing } from "./components/Pairing";
import { IS_DESKTOP, useMobileLayout } from "./platform";
import { MobileApp } from "./components/Mobile";
import { remoteToken } from "./web/remote";
import { useShortcuts } from "./shortcuts";
import { mainView, overlayOpen, useApp } from "./store";
import { focusTerminal } from "./terminals";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { UpdateDialog } from "./components/UpdateDialog";
import { Toast } from "./components/Toast";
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
import { GitHubView } from "./components/GitHubView";

/** In a browser, pairing comes first; then the app, as on the desktop. */
export function App() {
  const [paired, setPaired] = useState(() => IS_DESKTOP || remoteToken() !== null);
  useEffect(() => setUnpairedHandler(() => setPaired(false)), []);
  const mobile = useMobileLayout();
  if (!paired) return <Pairing onPaired={() => setPaired(true)} />;
  return mobile ? <MobileApp /> : <Hub />;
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
  const sidebarOpen = useApp((s) => s.sidebarOpen);
  const view = useApp(mainView);
  const showHome = view === "home";
  const showFiles = useApp((s) => s.filesOpen && view === "terminals" && s.active !== null);
  const filesWidth = useApp((s) => s.filesWidth);
  const overlay = useApp(overlayOpen);

  useDaemon();
  useShortcuts();
  useUpdates();

  // Give the keyboard back to the terminal when overlays close.
  useEffect(() => {
    if (!overlay && view === "terminals") focusTerminal(active);
  }, [overlay, active, view]);


  return (
    <div className={`app${sidebarOpen ? " with-sidebar" : ""}`}>
      {sidebarOpen && <Sidebar />}
      <div className="main">
        <TabBar />
        <div className="main-body" style={{ "--files-w": showFiles ? `${filesWidth}px` : "0px" } as CSSProperties}>
          <Workspace hidden={view !== "terminals"} />
          {showHome && <Home />}
          {view === "github" && <GitHubView />}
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
      <Toast />
      <ContextMenu />
      <ConfirmDialog />
      <UpdateDialog />
    </div>
  );
}

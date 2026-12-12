// User-level operations shared by shortcuts, the palette and the UI.

import { createSession, recentDirs, request } from "./daemon";
import { profileSpec, type LaunchSpec, type Profile, type SessionId } from "./protocol";
import { useApp } from "./store";

const LAST_PROFILE_KEY = "agentshub.lastProfile";

export function lastProfileName(): string | null {
  return localStorage.getItem(LAST_PROFILE_KEY);
}

export async function launch(spec: LaunchSpec): Promise<void> {
  const info = await createSession(spec);
  if (spec.profile) localStorage.setItem(LAST_PROFILE_KEY, spec.profile);
  useApp.setState((s) => ({
    sessions: { ...s.sessions, [info.id]: s.sessions[info.id] ?? info },
    order: s.order.includes(info.id) ? s.order : [...s.order, info.id],
    active: info.id,
    launcherOpen: false,
  }));
}

/** Starts `profile` in the most recently used folder (or opens the launcher). */
export async function quickLaunch(profile: Profile) {
  const dirs = await recentDirs().catch(() => []);
  if (dirs.length === 0) {
    useApp.setState({ launcherOpen: true });
    return;
  }
  await launch(profileSpec(profile, dirs[0].path)).catch((e) => console.error(e));
}

export function activeId(): SessionId | null {
  return useApp.getState().active;
}

export function cycleTabs(delta: number) {
  const { order, active, activate } = useApp.getState();
  if (order.length === 0) return;
  const i = active ? order.indexOf(active) : -1;
  activate(order[(i + delta + order.length) % order.length]);
}

export function goToTab(n: number) {
  const { order, activate } = useApp.getState();
  if (order[n]) activate(order[n]);
}

/** Next session that needs the user, waiting ones first, cycling after the active tab. */
export function nextAttention() {
  const { order, sessions, active, activate } = useApp.getState();
  const start = active ? order.indexOf(active) : -1;
  const rotated = [...order.slice(start + 1), ...order.slice(0, start + 1)];
  const pick =
    rotated.find((id) => sessions[id]?.status === "waiting") ??
    rotated.find((id) => sessions[id]?.attention);
  if (pick) activate(pick);
}

/** Another open session (not being closed) runs in the worktree at `path`. */
function worktreeStillUsed(path: string, except: SessionId): boolean {
  const { sessions, closing } = useApp.getState();
  return Object.values(sessions).some(
    (s) => s.id !== except && !closing.includes(s.id) && s.status !== "exited" && s.worktree?.path === path,
  );
}

export function closeSession(id: SessionId | null = activeId()) {
  if (!id) return;
  const info = useApp.getState().sessions[id];
  if (!info) return;
  const finish = () => {
    useApp.setState((s) => ({ closing: [...s.closing, id] }));
    const method = info.status === "exited" ? "remove" : "kill";
    request({ method, params: { session: id } }).catch(() => {});
    // Last session of a worktree: decide what happens to it.
    if (info.worktree && !worktreeStillUsed(info.worktree.path, id)) {
      useApp.setState({ worktreeDialog: info.worktree.path });
    }
  };
  if (info.status === "exited") {
    finish();
    return;
  }
  useApp.setState({
    confirm: {
      title: `Stop “${info.name}”?`,
      body:
        "The process will be terminated. Its conversation can still be resumed later." +
        (info.worktree ? ` Then you can keep, merge or delete its worktree (${info.worktree.branch}).` : ""),
      confirmLabel: "Stop session",
      onConfirm: finish,
    },
  });
}

/**
 * Starts an exited session again with the same settings, resuming the agent's
 * conversation when its id is known. The new session replaces the old tab.
 */
export function restartSession(id: SessionId) {
  const info = useApp.getState().sessions[id];
  if (!info) return;
  const spec: LaunchSpec = { ...info.spec, name: info.name, resume: info.agent_session_id ?? null };
  const at = useApp.getState().order.indexOf(id);
  launch(spec)
    .then(() => {
      // Put the new tab where the old one was.
      useApp.setState((s) => {
        const fresh = s.active;
        if (!fresh || at < 0) return {};
        const order = s.order.filter((x) => x !== fresh);
        order.splice(at, 0, fresh);
        return { order };
      });
      return request({ method: "remove", params: { session: id } });
    })
    .catch((e) => console.error(e));
}

// User-level operations shared by shortcuts, the palette and the UI.

import { createSession, request } from "./daemon";
import type { AgentKind, LaunchSpec, SessionId } from "./protocol";
import { useApp } from "./store";

const RECENT_KEY = "agentshub.recentDirs";

export function recentDirs(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function rememberDir(dir: string) {
  const next = [dir, ...recentDirs().filter((d) => d !== dir)].slice(0, 10);
  localStorage.setItem(RECENT_KEY, JSON.stringify(next));
}

export async function launch(spec: LaunchSpec): Promise<void> {
  const info = await createSession(spec);
  rememberDir(info.cwd);
  useApp.setState((s) => ({
    sessions: { ...s.sessions, [info.id]: s.sessions[info.id] ?? info },
    order: s.order.includes(info.id) ? s.order : [...s.order, info.id],
    active: info.id,
    launcherOpen: false,
  }));
}

/** Quick start: same agent in the most recent folder. */
export function quickLaunch(agent: AgentKind) {
  const cwd = recentDirs()[0];
  if (!cwd) {
    useApp.setState({ launcherOpen: true });
    return;
  }
  launch({ agent, cwd }).catch((e) => console.error(e));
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

export function closeSession(id: SessionId | null = activeId()) {
  if (!id) return;
  const info = useApp.getState().sessions[id];
  if (!info) return;
  const finish = () => {
    useApp.setState((s) => ({ closing: [...s.closing, id] }));
    if (info.status === "exited") {
      request({ method: "remove", params: { session: id } }).catch(() => {});
    } else {
      request({ method: "kill", params: { session: id } }).catch(() => {});
    }
  };
  if (info.status === "exited") {
    finish();
    return;
  }
  useApp.setState({
    confirm: {
      title: `Stop “${info.name}”?`,
      body: "The process will be terminated. Its conversation can still be resumed later.",
      confirmLabel: "Stop session",
      onConfirm: finish,
    },
  });
}

/** Starts an exited session again, resuming the conversation when the agent's id is known. */
export function restartSession(id: SessionId) {
  const info = useApp.getState().sessions[id];
  if (!info) return;
  const spec: LaunchSpec = { agent: info.agent, cwd: info.cwd, name: info.name };
  if (info.agent === "custom") spec.command = info.argv;
  if (info.agent_session_id) spec.resume = info.agent_session_id;
  launch(spec)
    .then(() => request({ method: "remove", params: { session: id } }))
    .catch((e) => console.error(e));
}

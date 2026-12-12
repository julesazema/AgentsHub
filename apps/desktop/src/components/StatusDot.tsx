import type { SessionStatus } from "../protocol";

const LABEL: Record<SessionStatus, string> = {
  starting: "Starting",
  working: "Working",
  waiting: "Waiting for you",
  idle: "Idle",
  exited: "Exited",
};

export function StatusDot({ status, attention }: { status: SessionStatus; attention: boolean }) {
  return (
    <span
      className={`status-dot ${status}${attention ? " attention" : ""}`}
      aria-label={LABEL[status] + (attention ? " (needs attention)" : "")}
    />
  );
}

export function statusLabel(status: SessionStatus): string {
  return LABEL[status];
}

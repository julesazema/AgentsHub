// Whether a pull request can be merged, and what to know before.

import type { GhMergeMethod, GhPullDetail, SessionInfo } from "./protocol";

export const MERGE_METHOD: Record<GhMergeMethod, { name: string; says: (commits: number, base: string) => string }> = {
  merge: { name: "Merge commit", says: (n, base) => `${count(n, "commit")} and a merge commit go into ${base}.` },
  squash: { name: "Squash", says: (n, base) => `${count(n, "commit")} squashed into one, on ${base}.` },
  rebase: { name: "Rebase", says: (n, base) => `${count(n, "commit")} replayed one by one on ${base}.` },
};

function count(n: number, what: string): string {
  return `${n} ${what}${n === 1 ? "" : "s"}`;
}

/** Why it cannot be merged now (null: it can). */
export function mergeBlock(pull: GhPullDetail): string | null {
  if (pull.draft || pull.merge?.state === "DRAFT") return "It is a draft: mark it ready on GitHub first.";
  if (pull.mergeable === "CONFLICTING" || pull.merge?.state === "DIRTY") return "Resolve the conflicts first.";
  if (pull.mergeable === "UNKNOWN") return "GitHub is still checking for conflicts.";
  if (pull.merge?.state === "BLOCKED") return "A rule of the repository is not met yet: a review or a check it requires.";
  if (pull.merge?.state === "BEHIND") return `Bring the branch up to date with ${pull.base} first.`;
  return null;
}

/** What may make one wait: failing or running checks, open comments, a session at work. */
export function mergeWarnings(pull: GhPullDetail, session?: Pick<SessionInfo, "name" | "status">): string[] {
  const of = (state: string) => pull.checks.filter((c) => c.state === state).length;
  const open = pull.threads.filter((t) => !t.resolved).length;
  return [
    of("failed") > 0 && `${count(of("failed"), "check")} failed`,
    of("pending") > 0 && `${count(of("pending"), "check")} still running`,
    pull.review === "changes_requested" && "A reviewer asked for changes",
    open > 0 && `${count(open, "open comment")} on the code`,
    session?.status === "working" && `The session “${session.name}” is still working on it`,
  ].filter((w) => w !== false);
}

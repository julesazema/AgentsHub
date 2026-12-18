// How a pull request's checks are laid out: a line of steps per GitHub Actions workflow.

import type { GhCheckRow } from "./protocol";

/** A check, with how many runs of it ended the same way (a workflow that runs on every event). */
export interface CheckStep extends GhCheckRow {
  runs: number;
}

export interface CheckGroup {
  /** The workflow (null: checks of other services, or of an older daemon). */
  workflow: string | null;
  steps: CheckStep[];
}

/** The checks by workflow, the biggest first. Runs of one check that ended the same way make
 * one step, the latest: a failure never hides behind a later success, as on GitHub. Steps keep
 * their place as they end. */
export function groupChecks(checks: GhCheckRow[]): CheckGroup[] {
  const groups = new Map<string | null, Map<string, CheckStep>>();
  checks.forEach((c, i) => {
    const workflow = c.workflow ?? null;
    const steps = groups.get(workflow) ?? new Map<string, CheckStep>();
    groups.set(workflow, steps);
    // Other services may use one name for different checks: theirs stay apart.
    const key = workflow === null ? String(i) : `${c.state} ${c.name}`;
    const same = steps.get(key);
    const latest = same && (same.started_at ?? "") > (c.started_at ?? "") ? same : c;
    steps.set(key, { ...latest, runs: (same?.runs ?? 0) + 1 });
  });
  return [...groups]
    .map(([workflow, steps]) => ({ workflow, steps: [...steps.values()].sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => b.steps.length - a.steps.length || (a.workflow ?? "").localeCompare(b.workflow ?? ""));
}

/** The workflow runs whose failed jobs can be run again: GitHub refuses while a run goes on. */
export function rerunnable(checks: GhCheckRow[]): number[] {
  const going = new Set(checks.filter((c) => c.state === "pending").map((c) => c.run_id));
  const failed = checks.filter((c) => c.state === "failed" && c.run_id && !going.has(c.run_id));
  return [...new Set(failed.map((c) => c.run_id!))];
}

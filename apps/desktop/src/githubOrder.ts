// Open issues in the project's order: by milestone, the one due soonest first, then
// milestones without a due date (in the order they were made), then issues without
// one; oldest issue first within each.

import type { GhIssue } from "./protocol";

export interface MilestoneGroup {
  /** Null: issues without a milestone. */
  title: string | null;
  due: string | null;
  issues: GhIssue[];
}

export function byMilestone(issues: GhIssue[]): MilestoneGroup[] {
  const groups = new Map<string, MilestoneGroup & { number: number }>();
  for (const issue of issues) {
    const key = issue.milestone ?? "";
    let group = groups.get(key);
    if (!group) {
      group = {
        title: issue.milestone,
        due: issue.milestone_due_on ?? null,
        number: issue.milestone_number ?? Number.MAX_SAFE_INTEGER,
        issues: [],
      };
      groups.set(key, group);
    }
    group.issues.push(issue);
  }
  const rank = (g: MilestoneGroup) => (g.title === null ? 2 : g.due === null ? 1 : 0);
  return [...groups.values()]
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (a.due && b.due ? Date.parse(a.due) - Date.parse(b.due) : 0) ||
        a.number - b.number,
    )
    .map(({ title, due, issues }) => ({ title, due, issues: [...issues].sort((a, b) => a.number - b.number) }));
}

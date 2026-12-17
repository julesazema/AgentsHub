// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { byMilestone } from "./githubOrder.ts";
import type { GhIssue } from "./protocol.ts";

function issue(number: number, milestone: string | null, due: string | null = null, n: number | null = null): GhIssue {
  return {
    number,
    title: `#${number}`,
    url: "",
    body: "",
    author: "a",
    created_at: "",
    updated_at: "",
    comments: 0,
    labels: [],
    milestone,
    milestone_due_on: due,
    milestone_number: n,
    assignees: [],
  };
}

test("issues by milestone: due soonest first, then undated, then none; oldest first within", () => {
  const groups = byMilestone([
    issue(9, null),
    issue(8, "Later", null, 4),
    issue(7, "1.5", "2027-03-01T00:00:00Z", 3),
    issue(3, "1.4", "2027-01-15T00:00:00Z", 2),
    issue(5, "Someday", null, 1),
    issue(1, "1.4", "2027-01-15T00:00:00Z", 2),
    issue(2, null),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.title, g.issues.map((i) => i.number)]),
    [
      ["1.4", [1, 3]],
      ["1.5", [7]],
      ["Someday", [5]],
      ["Later", [8]],
      [null, [2, 9]],
    ],
  );
});

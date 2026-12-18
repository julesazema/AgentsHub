// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { groupChecks, rerunnable } from "./githubChecks.ts";
import type { GhCheckRow } from "./protocol.ts";

const check = (name: string, state: GhCheckRow["state"], workflow: string | null, started_at?: string): GhCheckRow => ({
  name,
  state,
  workflow,
  started_at,
  url: started_at ?? null,
  title: null,
});

test("repeated runs of a check make one line, the latest", () => {
  const [group] = groupChecks([
    check("notify", "passed", "Teams", "2026-12-17T09:30:00Z"),
    check("notify", "passed", "Teams", "2026-12-17T09:41:00Z"),
    check("notify", "passed", "Teams", "2026-12-17T09:33:00Z"),
  ]);
  assert.equal(group.steps.length, 1);
  assert.equal(group.steps[0].runs, 3);
  assert.equal(group.steps[0].url, "2026-12-17T09:41:00Z");
});

test("a failed run stays beside a later success", () => {
  const [group] = groupChecks([
    check("notify", "failed", "Teams", "2026-12-17T09:30:00Z"),
    check("notify", "passed", "Teams", "2026-12-17T09:41:00Z"),
  ]);
  assert.deepEqual(group.steps.map((l) => l.state), ["failed", "passed"]);
});

test("the biggest workflow comes first, its steps in a steady order", () => {
  const groups = groupChecks([check("notify", "passed", "Teams"), check("lint", "failed", "CI"), check("build", "pending", "CI")]);
  assert.deepEqual(groups.map((g) => g.workflow), ["CI", "Teams"]);
  assert.deepEqual(groups[0].steps.map((l) => l.name), ["build", "lint"]);
});

test("checks without a workflow are never merged", () => {
  const [group] = groupChecks([check("ci", "passed", null), check("ci", "passed", null)]);
  assert.equal(group.steps.length, 2);
});

test("only runs that ended can be run again, each once", () => {
  const run = (state: GhCheckRow["state"], run_id: number | null) => ({ ...check("x", state, "CI"), run_id });
  assert.deepEqual(rerunnable([run("failed", 1), run("failed", 1), run("passed", 1), run("failed", 2), run("pending", 2), run("failed", null)]), [1]);
});

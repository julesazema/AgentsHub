// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MERGE_METHOD, mergeBlock, mergeWarnings } from "./githubMerge.ts";
import type { GhPullDetail } from "./protocol.ts";

const pull = (o: Partial<GhPullDetail> = {}) =>
  ({
    draft: false, mergeable: "MERGEABLE", base: "main", checks: [], threads: [], review: "none",
    merge: { methods: ["merge"], state: "CLEAN", deletes_branch: false }, ...o,
  }) as unknown as GhPullDetail;
const state = (s: string) => ({ methods: ["merge"], state: s, deletes_branch: false }) as GhPullDetail["merge"];

test("what keeps a pull request from being merged", () => {
  assert.equal(mergeBlock(pull()), null);
  // Failing checks no rule requires, hooks, a state GitHub has not worked out: up to the user.
  for (const s of ["UNSTABLE", "HAS_HOOKS", "UNKNOWN"]) assert.equal(mergeBlock(pull({ merge: state(s) })), null);
  assert.match(mergeBlock(pull({ draft: true }))!, /draft/);
  assert.match(mergeBlock(pull({ mergeable: "CONFLICTING" }))!, /conflicts/);
  assert.match(mergeBlock(pull({ mergeable: "UNKNOWN" }))!, /still checking/);
  assert.match(mergeBlock(pull({ merge: state("BLOCKED") }))!, /rule/);
  assert.match(mergeBlock(pull({ merge: state("BEHIND") }))!, /up to date with main/);
});

test("what to know before merging", () => {
  assert.deepEqual(mergeWarnings(pull()), []);
  const checks = ["failed", "passed", "pending", "pending"].map((s) => ({ state: s }));
  const threads = [{ resolved: false }, { resolved: true }];
  const busy = pull({ checks, threads, review: "changes_requested" } as unknown as Partial<GhPullDetail>);
  assert.deepEqual(mergeWarnings(busy, { name: "Fix", status: "working" }), [
    "1 check failed",
    "2 checks still running",
    "A reviewer asked for changes",
    "1 open comment on the code",
    "The session “Fix” is still working on it",
  ]);
  assert.deepEqual(mergeWarnings(pull(), { name: "Fix", status: "idle" }), []);
  assert.equal(MERGE_METHOD.squash.says(1, "main"), "1 commit squashed into one, on main.");
});

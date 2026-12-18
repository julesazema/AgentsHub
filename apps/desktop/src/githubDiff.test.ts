// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { foldedAtFirst, noPatch, parsePatch, placeThreads } from "./githubDiff.ts";
import type { GhFile, GhReviewThread } from "./protocol.ts";

const file = (path: string, o: Partial<GhFile> = {}): GhFile => ({
  path, from: null, status: "modified", additions: 1, deletions: 0, patch: "", ...o,
});
const thread = (line: number | null, o: Partial<GhReviewThread> = {}): GhReviewThread => ({
  path: "a.ts", line, resolved: false, outdated: false, comments: [], ...o,
});

const PATCH = [
  "@@ -10,4 +10,4 @@ function list() {",
  " const a = 1;",
  "-const limit = 500;",
  "+const limit = 100;",
  " const b = 2;",
  "@@ -40,2 +40 @@",
  " end",
  "-",
  "\\ No newline at end of file",
].join("\n");

test("numbers the lines of each side", () => {
  const [first, second] = parsePatch(PATCH);
  assert.equal(first.line, 10);
  assert.equal(first.context, "function list() {");
  assert.deepEqual(first.rows.map((r) => [r.kind, r.old, r.new]), [
    ["same", 10, 10],
    ["del", 11, null],
    ["add", null, 11],
    ["same", 12, 12],
  ]);
  assert.deepEqual(second.rows.map((r) => [r.kind, r.old, r.new, r.text]), [
    ["same", 40, 40, "end"],
    ["del", 41, null, ""],
    ["note", null, null, "No newline at end of file"],
  ]);
});

test("lines that look like git's headers stay lines", () => {
  const [hunk] = parsePatch("@@ -1,2 +1,2 @@\n--- a title\n+++ a title\n x");
  assert.deepEqual(hunk.rows.map((r) => [r.kind, r.text]), [["del", "-- a title"], ["add", "++ a title"], ["same", "x"]]);
});

test("a file removed whole starts at its old lines", () => {
  assert.equal(parsePatch("@@ -1,1 +0,0 @@\n-x")[0].line, 1);
});

test("marks what changed in a line, not in one rewritten", () => {
  const [, del, add] = parsePatch(PATCH)[0].rows;
  assert.equal(del.text.slice(...del.mark!), "500");
  assert.equal(add.text.slice(...add.mark!), "100");
  const rows = parsePatch("@@ -1 +1 @@\n-    return all(orders);\n+    for (const x of cursor) {")[0].rows;
  assert.ok(rows.every((r) => !r.mark));
  // Only an addition within the line: nothing to mark on the old one.
  const [old, now] = parsePatch("@@ -1 +1 @@\n-call(a, b)\n+call(a, b, c)")[0].rows;
  assert.equal(old.mark, undefined);
  assert.equal(now.text.slice(...now.mark!), ", c");
});

test("folds what is rarely read, and what comes after a lot", () => {
  const files = [
    file("src/a.ts", { additions: 500 }),
    file("web/package-lock.json"),
    file("Cargo.lock"),
    file("old.ts", { status: "removed" }),
    file("huge.ts", { additions: 700 }),
    ...Array.from({ length: 6 }, (_, i) => file(`src/${i}.ts`, { additions: 500 })),
    file("small.ts"),
  ];
  assert.deepEqual(foldedAtFirst(files), ["web/package-lock.json", "Cargo.lock", "old.ts", "huge.ts", "src/5.ts", "small.ts"]);
});

test("says why a file has no changes to show", () => {
  assert.match(noPatch(file("a", { additions: 9000 })), /Too many/);
  assert.match(noPatch(file("a", { additions: 0, status: "renamed" })), /Renamed/);
  assert.match(noPatch(file("a.png", { additions: 0, status: "added" })), /binary/);
});

test("puts threads on their line, on the side they were written", () => {
  const hunks = parsePatch(PATCH);
  const added = thread(11);
  const removed = thread(11, { old_side: true });
  const gone = thread(null, { outdated: true });
  const { byRow, loose } = placeThreads(hunks, [added, removed, gone, thread(300)]);
  assert.deepEqual(byRow.get(hunks[0].rows[2]), [added]);
  assert.deepEqual(byRow.get(hunks[0].rows[1]), [removed]);
  assert.equal(loose.length, 2);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { moveProject, ORDER_MAX, sortByOrder, withNewProjects } from "./projectOrder.ts";

const items = (...paths: string[]) => paths.map((path) => ({ path }));
const paths = (xs: { path: string }[]) => xs.map((x) => x.path);

test("projects follow the chosen order, unknown ones after in their own order", () => {
  assert.deepEqual(paths(sortByOrder(items("a", "x", "b", "y", "c"), ["c", "a", "b"])), ["c", "a", "b", "x", "y"]);
});

test("new projects go to the end; known ones keep their place", () => {
  const order = ["b", "a"];
  assert.equal(withNewProjects(order, ["a", "b"]), order, "unchanged when nothing is new");
  assert.deepEqual(withNewProjects(order, ["c", "a", "c"]), ["b", "a", "c"], "b is kept while it has no session");
});

test("the order forgets the oldest projects not shown, past its limit", () => {
  const order = Array.from({ length: ORDER_MAX }, (_, i) => `p${i}`);
  const next = withNewProjects(order, ["p0", "new"]);
  assert.equal(next.length, ORDER_MAX);
  assert.deepEqual([next[0], next[1], next.at(-1)], ["p0", "p2", "new"]);
});

test("moving a project before another or to the end", () => {
  assert.deepEqual(moveProject(["a", "b", "c"], "c", "a"), ["c", "a", "b"]);
  assert.deepEqual(moveProject(["a", "b", "c"], "a", "c"), ["b", "a", "c"]);
  assert.deepEqual(moveProject(["a", "b", "c"], "a", null), ["b", "c", "a"]);
  assert.deepEqual(moveProject(["a", "b", "c"], "b", "b"), ["a", "b", "c"]);
});

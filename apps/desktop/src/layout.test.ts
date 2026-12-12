// Run with `npm test` (Node's test runner; Node strips the TypeScript types).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  allSessions,
  dividers,
  leaves,
  neighbor,
  newTab,
  placeSession,
  rects,
  removeSession,
  sanitize,
  setFocus,
  setRatio,
  sync,
  type Tab,
} from "./layout.ts";

/** a | (b over c) */
function threePanes(): Tab[] {
  let tabs = [newTab("a", "t1")];
  tabs = placeSession(tabs, "b", { kind: "split", target: "a", side: "right" });
  tabs = placeSession(tabs, "c", { kind: "split", target: "b", side: "down" });
  return tabs;
}

test("splitting builds the tree and focuses the new pane", () => {
  const tabs = threePanes();
  assert.equal(tabs.length, 1);
  assert.deepEqual(leaves(tabs[0].root), ["a", "b", "c"]);
  assert.equal(tabs[0].focus, "c");
  const r = rects(tabs[0].root);
  assert.deepEqual(r.get("a"), { x: 0, y: 0, w: 0.5, h: 1 });
  assert.deepEqual(r.get("b"), { x: 0.5, y: 0, w: 0.5, h: 0.5 });
  assert.deepEqual(r.get("c"), { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  assert.equal(dividers(tabs[0].root).length, 2);
});

test("left and up put the new pane first", () => {
  let tabs = [newTab("a", "t1")];
  tabs = placeSession(tabs, "b", { kind: "split", target: "a", side: "up" });
  assert.deepEqual(leaves(tabs[0].root), ["b", "a"]);
  assert.equal(tabs[0].root.kind === "split" && tabs[0].root.dir, "column");
});

test("neighbors follow geometry", () => {
  const root = threePanes()[0].root;
  assert.equal(neighbor(root, "a", "right"), "b"); // same distance, b listed first, equal overlap
  assert.equal(neighbor(root, "c", "left"), "a");
  assert.equal(neighbor(root, "c", "up"), "b");
  assert.equal(neighbor(root, "b", "down"), "c");
  assert.equal(neighbor(root, "a", "left"), null);
  assert.equal(neighbor(root, "b", "up"), null);
});

test("removing a pane hands focus to its sibling and drops empty tabs", () => {
  let tabs = threePanes();
  tabs = removeSession(tabs, "c");
  assert.deepEqual(leaves(tabs[0].root), ["a", "b"]);
  assert.equal(tabs[0].focus, "b");
  tabs = removeSession(tabs, "b");
  assert.deepEqual(tabs[0].root, { kind: "leaf", session: "a" });
  assert.equal(tabs[0].focus, "a");
  assert.deepEqual(removeSession(tabs, "a"), []);
  assert.equal(removeSession(tabs, "zzz"), tabs, "unknown session: unchanged");
});

test("placing moves a session between tabs", () => {
  let tabs = [newTab("a", "t1"), newTab("b", "t2")];
  tabs = placeSession(tabs, "b", { kind: "split", target: "a", side: "right" });
  assert.equal(tabs.length, 1);
  assert.deepEqual(leaves(tabs[0].root), ["a", "b"]);
  tabs = placeSession(tabs, "b", { kind: "tab" });
  assert.deepEqual(tabs.map((t) => leaves(t.root)), [["a"], ["b"]]);
  // Unknown target: falls back to a new tab.
  tabs = placeSession(tabs, "c", { kind: "split", target: "gone", side: "right" });
  assert.deepEqual(allSessions(tabs), ["a", "b", "c"]);
  // Splitting a pane with itself does nothing.
  assert.equal(placeSession(tabs, "a", { kind: "split", target: "a", side: "right" }), tabs);
  // Inserting a tab at an index.
  tabs = placeSession(tabs, "d", { kind: "tab", index: 0 });
  assert.deepEqual(allSessions(tabs), ["d", "a", "b", "c"]);
});

test("replace keeps the position (restart)", () => {
  let tabs = threePanes();
  tabs = placeSession(tabs, "b2", { kind: "replace", target: "b" });
  assert.deepEqual(leaves(tabs[0].root), ["a", "b2", "c"]);
  assert.equal(tabs[0].focus, "c", "focus stays where it was");
});

test("ratios are clamped and addressed by path", () => {
  const root = threePanes()[0].root;
  const wider = setRatio(root, [], 0.99);
  assert.equal(wider.kind === "split" && wider.ratio, 0.9);
  const inner = setRatio(root, ["b"], 0.25);
  assert.deepEqual(rects(inner).get("b"), { x: 0.5, y: 0, w: 0.5, h: 0.25 });
});

test("sync drops unknown sessions and adds new ones", () => {
  const tabs = sync(threePanes(), ["a", "c", "d"]);
  assert.deepEqual(tabs.map((t) => leaves(t.root)), [["a", "c"], ["d"]]);
});

test("focus moves within a tab and unzooms", () => {
  const tabs = [{ ...threePanes()[0], zoomed: true }];
  const next = setFocus(tabs, "a");
  assert.equal(next[0].focus, "a");
  assert.equal(next[0].zoomed, false);
  assert.equal(setFocus(next, "a"), next);
});

test("sanitize rejects bad saved data", () => {
  const good = threePanes();
  assert.deepEqual(sanitize(JSON.parse(JSON.stringify(good))), good.map((t) => ({ ...t, zoomed: false })));
  assert.deepEqual(sanitize("nope"), []);
  assert.deepEqual(sanitize([{ id: "x", root: { kind: "split", dir: "row", ratio: 2 } }]), []);
  // The same session twice: the second tab is dropped.
  assert.deepEqual(
    sanitize([newTab("a", "1"), newTab("a", "2")]).map((t) => t.id),
    ["1"],
  );
  assert.equal(sanitize([{ id: "x", root: { kind: "leaf", session: "s" }, focus: "other" }])[0].focus, "s");
});

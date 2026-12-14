// Run with `npm test` (Node's test runner; Node strips the TypeScript types).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  allSessions,
  dividers,
  leaves,
  mergeTab,
  moveTab,
  neighbor,
  newTab,
  placeSession,
  rects,
  removeSession,
  sanitize,
  sessionToTab,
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

test("tabs move before another tab or to the end", () => {
  const tabs = [newTab("a", "t1"), newTab("b", "t2"), newTab("c", "t3")];
  const ids = (t: Tab[]) => t.map((x) => x.id);
  assert.deepEqual(ids(moveTab(tabs, "t3", "t1")), ["t3", "t1", "t2"]);
  assert.deepEqual(ids(moveTab(tabs, "t1", "t3")), ["t2", "t1", "t3"]);
  assert.deepEqual(ids(moveTab(tabs, "t1", null)), ["t2", "t3", "t1"]);
  assert.equal(moveTab(tabs, "t2", "t2"), tabs);
  assert.equal(moveTab(tabs, "nope", "t1"), tabs);
});

test("a pane becomes a tab before another tab", () => {
  const tabs = [...threePanes(), newTab("d", "t2")];
  const next = sessionToTab(tabs, "b", "t2");
  assert.equal(next.length, 3);
  assert.deepEqual(leaves(next[0].root), ["a", "c"]);
  assert.deepEqual(leaves(next[1].root), ["b"]);
  assert.equal(next[2].id, "t2");
  assert.deepEqual(next.map((t) => leaves(t.root)).at(-1), ["d"]);
  assert.deepEqual(leaves(sessionToTab(tabs, "b", null).at(-1)!.root), ["b"]);
});

test("a whole tab merges beside a pane of another tab", () => {
  const tabs = [newTab("x", "t0"), ...threePanes()];
  const next = mergeTab(tabs, "t1", "x", "down");
  assert.equal(next.length, 1);
  assert.equal(next[0].id, "t0");
  assert.deepEqual(leaves(next[0].root), ["x", "a", "b", "c"]);
  assert.equal(next[0].focus, "c");
  const r = rects(next[0].root);
  assert.deepEqual(r.get("x"), { x: 0, y: 0, w: 1, h: 0.5 });
  assert.deepEqual(r.get("a"), { x: 0, y: 0.5, w: 0.5, h: 0.5 });
  // Onto itself: nothing changes.
  assert.equal(mergeTab(tabs, "t1", "a", "left"), tabs);
});

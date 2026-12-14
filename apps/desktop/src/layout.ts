// Tabs and split panes. A tab holds a binary tree of panes; each leaf shows one
// session. Pure functions only (tested in layout.test.ts): the store applies them.

import type { SessionId } from "./protocol";

/** `row`: side by side (a left, b right). `column`: stacked (a top, b bottom). */
export type Dir = "row" | "column";
export type Side = "left" | "right" | "up" | "down";

export type PaneNode =
  | { kind: "leaf"; session: SessionId }
  | { kind: "split"; dir: Dir; ratio: number; a: PaneNode; b: PaneNode };

export interface Tab {
  id: string;
  root: PaneNode;
  /** Pane that has (or last had) the keyboard in this tab. */
  focus: SessionId;
  /** Show only the focused pane. */
  zoomed?: boolean;
}

/** Fractions of the tab's area. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Placement =
  | { kind: "tab"; index?: number }
  | { kind: "split"; target: SessionId; side: Side }
  | { kind: "replace"; target: SessionId };

const MIN_RATIO = 0.1;
const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };

let counter = 0;
export function newTabId(): string {
  counter += 1;
  return `t${Date.now().toString(36)}${counter.toString(36)}`;
}

export function leaf(session: SessionId): PaneNode {
  return { kind: "leaf", session };
}

export function newTab(session: SessionId, id = newTabId()): Tab {
  return { id, root: leaf(session), focus: session };
}

/** Sessions in reading order (left to right, top to bottom). */
export function leaves(node: PaneNode): SessionId[] {
  return node.kind === "leaf" ? [node.session] : [...leaves(node.a), ...leaves(node.b)];
}

export function contains(node: PaneNode, session: SessionId): boolean {
  return node.kind === "leaf" ? node.session === session : contains(node.a, session) || contains(node.b, session);
}

export function findTab(tabs: Tab[], session: SessionId): Tab | undefined {
  return tabs.find((t) => contains(t.root, session));
}

/** All sessions, tab by tab. */
export function allSessions(tabs: Tab[]): SessionId[] {
  return tabs.flatMap((t) => leaves(t.root));
}

/** Replaces the `target` leaf with a split holding it and `session` on `side`. */
export function splitLeaf(node: PaneNode, target: SessionId, session: SessionId, side: Side): PaneNode {
  return splitLeafWith(node, target, leaf(session), side);
}

/** Replaces the `target` leaf with a split holding it and `insert` (any tree) on `side`. */
function splitLeafWith(node: PaneNode, target: SessionId, insert: PaneNode, side: Side): PaneNode {
  if (node.kind === "leaf") {
    if (node.session !== target) return node;
    const dir: Dir = side === "left" || side === "right" ? "row" : "column";
    const first = side === "left" || side === "up";
    return { kind: "split", dir, ratio: 0.5, a: first ? insert : node, b: first ? node : insert };
  }
  return { ...node, a: splitLeafWith(node.a, target, insert, side), b: splitLeafWith(node.b, target, insert, side) };
}

/** The tree without `session` (its sibling takes the parent's place); null if empty. */
export function removeLeaf(node: PaneNode, session: SessionId): PaneNode | null {
  if (node.kind === "leaf") return node.session === session ? null : node;
  const a = removeLeaf(node.a, session);
  const b = removeLeaf(node.b, session);
  if (!a) return b;
  if (!b) return a;
  return a === node.a && b === node.b ? node : { ...node, a, b };
}

export function replaceLeaf(node: PaneNode, old: SessionId, next: SessionId): PaneNode {
  if (node.kind === "leaf") return node.session === old ? leaf(next) : node;
  return { ...node, a: replaceLeaf(node.a, old, next), b: replaceLeaf(node.b, old, next) };
}

/** Path from the root to a split: "a"/"b" at each level. */
export type SplitPath = ("a" | "b")[];

export function setRatio(node: PaneNode, path: SplitPath, ratio: number): PaneNode {
  if (node.kind === "leaf") return node;
  if (path.length === 0) {
    return { ...node, ratio: Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, ratio)) };
  }
  const [head, ...rest] = path;
  return { ...node, [head]: setRatio(node[head], rest, ratio) };
}

function halves(node: Extract<PaneNode, { kind: "split" }>, r: Rect): [Rect, Rect] {
  return node.dir === "row"
    ? [
        { x: r.x, y: r.y, w: r.w * node.ratio, h: r.h },
        { x: r.x + r.w * node.ratio, y: r.y, w: r.w * (1 - node.ratio), h: r.h },
      ]
    : [
        { x: r.x, y: r.y, w: r.w, h: r.h * node.ratio },
        { x: r.x, y: r.y + r.h * node.ratio, w: r.w, h: r.h * (1 - node.ratio) },
      ];
}

/** Where each pane goes. */
export function rects(node: PaneNode, rect: Rect = FULL, out = new Map<SessionId, Rect>()): Map<SessionId, Rect> {
  if (node.kind === "leaf") {
    out.set(node.session, rect);
  } else {
    const [ra, rb] = halves(node, rect);
    rects(node.a, ra, out);
    rects(node.b, rb, out);
  }
  return out;
}

export interface Divider {
  path: SplitPath;
  dir: Dir;
  /** Area of the split this divider resizes. */
  rect: Rect;
  ratio: number;
}

export function dividers(node: PaneNode, rect: Rect = FULL, path: SplitPath = []): Divider[] {
  if (node.kind === "leaf") return [];
  const [ra, rb] = halves(node, rect);
  return [
    { path, dir: node.dir, rect, ratio: node.ratio },
    ...dividers(node.a, ra, [...path, "a"]),
    ...dividers(node.b, rb, [...path, "b"]),
  ];
}

const EPS = 1e-6;

/** The pane next to `from` on `side`: the closest one that overlaps it, then the most overlapping. */
export function neighbor(node: PaneNode, from: SessionId, side: Side): SessionId | null {
  const all = rects(node);
  const f = all.get(from);
  if (!f) return null;
  let best: { id: SessionId; distance: number; overlap: number } | null = null;
  for (const [id, r] of all) {
    if (id === from) continue;
    let distance: number;
    let overlap: number;
    const horizontal = side === "left" || side === "right";
    if (horizontal) {
      distance = side === "right" ? r.x - (f.x + f.w) : f.x - (r.x + r.w);
      overlap = Math.min(f.y + f.h, r.y + r.h) - Math.max(f.y, r.y);
    } else {
      distance = side === "down" ? r.y - (f.y + f.h) : f.y - (r.y + r.h);
      overlap = Math.min(f.x + f.w, r.x + r.w) - Math.max(f.x, r.x);
    }
    if (distance < -EPS || overlap <= EPS) continue;
    if (!best || distance < best.distance - EPS || (Math.abs(distance - best.distance) <= EPS && overlap > best.overlap)) {
      best = { id, distance, overlap };
    }
  }
  return best?.id ?? null;
}

/** The pane that should get the keyboard after `session` leaves `node`. */
function successor(node: PaneNode, session: SessionId): SessionId | null {
  if (node.kind === "leaf") return null;
  if (node.a.kind === "leaf" && node.a.session === session) return leaves(node.b)[0];
  if (node.b.kind === "leaf" && node.b.session === session) return leaves(node.a).at(-1) ?? null;
  return contains(node.a, session) ? successor(node.a, session) : successor(node.b, session);
}

/** Takes `session` out of its tab; a tab left empty disappears. */
export function removeSession(tabs: Tab[], session: SessionId): Tab[] {
  const tab = findTab(tabs, session);
  if (!tab) return tabs;
  const root = removeLeaf(tab.root, session);
  if (!root) return tabs.filter((t) => t !== tab);
  const focus = tab.focus === session ? (successor(tab.root, session) ?? leaves(root)[0]) : tab.focus;
  return tabs.map((t) => (t === tab ? { ...t, root, focus, zoomed: t.zoomed && leaves(root).length > 1 } : t));
}

/** Puts `session` somewhere, first taking it out of wherever it was. */
export function placeSession(tabs: Tab[], session: SessionId, placement: Placement): Tab[] {
  if (placement.kind !== "tab" && placement.target === session) return tabs;
  const rest = removeSession(tabs, session);
  if (placement.kind !== "tab") {
    const host = findTab(rest, placement.target);
    if (host) {
      const root =
        placement.kind === "split"
          ? splitLeaf(host.root, placement.target, session, placement.side)
          : replaceLeaf(host.root, placement.target, session);
      const focus = placement.kind === "replace" && host.focus !== placement.target ? host.focus : session;
      return rest.map((t) => (t === host ? { ...t, root, focus, zoomed: false } : t));
    }
  }
  const index = placement.kind === "tab" && placement.index !== undefined ? placement.index : rest.length;
  const next = [...rest];
  next.splice(Math.max(0, Math.min(index, next.length)), 0, newTab(session));
  return next;
}

/** Moves tab `id` before tab `before` (to the end when null or unknown). */
export function moveTab(tabs: Tab[], id: string, before: string | null): Tab[] {
  const tab = tabs.find((t) => t.id === id);
  if (!tab || id === before) return tabs;
  const rest = tabs.filter((t) => t !== tab);
  const at = rest.findIndex((t) => t.id === before);
  rest.splice(at < 0 ? rest.length : at, 0, tab);
  return rest;
}

/** Takes `session` out of its tab into a tab of its own, before tab `before` (at the end when null). */
export function sessionToTab(tabs: Tab[], session: SessionId, before: string | null): Tab[] {
  const rest = removeSession(tabs, session);
  const at = rest.findIndex((t) => t.id === before);
  return placeSession(rest, session, { kind: "tab", index: at < 0 ? rest.length : at });
}

/** Puts every pane of tab `id` beside the `target` pane of another tab, as one block. */
export function mergeTab(tabs: Tab[], id: string, target: SessionId, side: Side): Tab[] {
  const tab = tabs.find((t) => t.id === id);
  const host = findTab(tabs, target);
  if (!tab || !host || host === tab) return tabs;
  const root = splitLeafWith(host.root, target, tab.root, side);
  return tabs.filter((t) => t !== tab).map((t) => (t === host ? { ...t, root, focus: tab.focus, zoomed: false } : t));
}

/** Keeps only `sessions` (removing panes of unknown ones) and gives new ones a tab. */
export function sync(tabs: Tab[], sessions: SessionId[]): Tab[] {
  const known = new Set(sessions);
  let next = tabs;
  for (const id of allSessions(tabs)) {
    if (!known.has(id)) next = removeSession(next, id);
  }
  const shown = new Set(allSessions(next));
  for (const id of sessions) {
    if (!shown.has(id)) next = [...next, newTab(id)];
  }
  return next;
}

export function setFocus(tabs: Tab[], session: SessionId): Tab[] {
  const tab = findTab(tabs, session);
  if (!tab || tab.focus === session) return tabs;
  return tabs.map((t) => (t === tab ? { ...t, focus: session, zoomed: false } : t));
}

function validNode(n: unknown, seen: Set<string>): n is PaneNode {
  if (typeof n !== "object" || n === null) return false;
  const node = n as Record<string, unknown>;
  if (node.kind === "leaf") {
    if (typeof node.session !== "string" || seen.has(node.session)) return false;
    seen.add(node.session);
    return true;
  }
  return (
    node.kind === "split" &&
    (node.dir === "row" || node.dir === "column") &&
    typeof node.ratio === "number" &&
    node.ratio > 0 &&
    node.ratio < 1 &&
    validNode(node.a, seen) &&
    validNode(node.b, seen)
  );
}

/** Saved tabs, or [] if the data is unusable. */
export function sanitize(raw: unknown): Tab[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const tabs: Tab[] = [];
  for (const t of raw) {
    if (typeof t !== "object" || t === null) continue;
    const tab = t as Record<string, unknown>;
    if (typeof tab.id !== "string" || !validNode(tab.root, seen)) continue;
    const root = tab.root as PaneNode;
    const focus = typeof tab.focus === "string" && contains(root, tab.focus) ? tab.focus : leaves(root)[0];
    tabs.push({ id: tab.id, root, focus, zoomed: tab.zoomed === true });
  }
  return tabs;
}

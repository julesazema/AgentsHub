// The order of projects in the sidebar, the home page and the phone: chosen by
// the user (dragged), new projects at the end. Kept for projects that have no
// session for now, so one comes back where it was.

/** How many projects the order remembers (the least recently added go first). */
export const ORDER_MAX = 100;

/** `items` sorted by `order`; those not in it keep their relative order, after the others. */
export function sortByOrder<T extends { path: string }>(items: T[], order: string[]): T[] {
  const rank = new Map(order.map((p, i) => [p, i]));
  return items
    .map((item, i) => ({ item, key: rank.get(item.path) ?? order.length + i }))
    .sort((a, b) => a.key - b.key)
    .map((x) => x.item);
}

/** `order` with the projects of `present` it lacks added at the end; the same array when none. */
export function withNewProjects(order: string[], present: string[]): string[] {
  const missing = present.filter((p, i) => !order.includes(p) && present.indexOf(p) === i);
  if (missing.length === 0) return order;
  const next = [...order, ...missing];
  // Forget the oldest projects not shown now, past the limit.
  while (next.length > ORDER_MAX) {
    const gone = next.findIndex((p) => !present.includes(p));
    if (gone < 0) break;
    next.splice(gone, 1);
  }
  return next;
}

/** `order` with `path` moved just before `before` (to the end when null). */
export function moveProject(order: string[], path: string, before: string | null): string[] {
  if (path === before) return order;
  const rest = order.filter((p) => p !== path);
  const at = before === null ? -1 : rest.indexOf(before);
  rest.splice(at < 0 ? rest.length : at, 0, path);
  return rest;
}

// Small choices remembered by key (a project, a board) across restarts.

/** A choice among `values` per key, kept in localStorage under `name`. */
export function kept<V extends string>(name: string, values: readonly V[]) {
  const read = (): Record<string, unknown> => {
    try {
      const all = JSON.parse(localStorage.getItem(name) ?? "{}");
      return all && typeof all === "object" && !Array.isArray(all) ? all : {};
    } catch {
      return {};
    }
  };
  return {
    get(key: string): V | undefined {
      const v = read()[key];
      return values.find((x) => x === v);
    },
    set(key: string, value: V) {
      const all = read();
      if (all[key] !== value) localStorage.setItem(name, JSON.stringify({ ...all, [key]: value }));
    },
  };
}

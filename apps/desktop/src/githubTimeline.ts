// The days of the roadmap's timeline, as `YYYY-MM-DD` in local time, and what a drag does to a card's dates.

export function parseDay(day: string): Date {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function formatDay(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function addDays(day: string, n: number): string {
  const d = parseDay(day);
  d.setDate(d.getDate() + n);
  return formatDay(d);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86_400_000);
}

/** The Monday on or before `day`. */
export function weekStart(day: string): string {
  return addDays(day, -((parseDay(day).getDay() + 6) % 7));
}

export interface Span {
  start: string;
  end: string;
}

/** move: the whole bar; start, end: one side of it; draw: dates given from the day `span` starts on. */
export type DragMode = "move" | "start" | "end" | "draw";

/** A card's dates once dragged by `n` days: its start never passes its end. */
export function dragSpan({ start, end }: Span, mode: DragMode, n: number): Span {
  if (mode === "move") return { start: addDays(start, n), end: addDays(end, n) };
  if (mode === "start") return { start: addDays(start, Math.min(n, daysBetween(start, end))), end };
  if (mode === "end") return { start, end: addDays(end, Math.max(n, -daysBetween(start, end))) };
  return n < 0 ? { start: addDays(start, n), end: start } : { start, end: addDays(start, n) };
}

/** Days shown before the first card and after the last one, to drag cards to. */
const BEFORE = 14;
const AFTER = 42;
/** A date typed wrong (2062 for 2026) does not stretch the axis further than this from today. */
const FURTHEST = 2 * 365;

/** The days the timeline covers: whole weeks, with every span and today in. */
export function timelineRange(spans: Span[], today: string): { start: string; days: number } {
  let [first, last] = [today, today];
  for (const s of spans) {
    if (s.start < first) first = s.start;
    if (s.end > last) last = s.end;
  }
  const [lowest, highest] = [addDays(today, -FURTHEST), addDays(today, FURTHEST)];
  const start = weekStart(addDays(first < lowest ? lowest : first, -BEFORE));
  const end = addDays(last > highest ? highest : last, AFTER);
  return { start, days: Math.ceil((daysBetween(start, end) + 1) / 7) * 7 };
}

/** The months of `days` days from `start`: where each begins, and how many of its days show. */
export function monthsOf(start: string, days: number): { day: string; at: number; days: number }[] {
  const months: { day: string; at: number; days: number }[] = [];
  for (let at = 0; at < days; ) {
    const day = addDays(start, at);
    const d = parseDay(day);
    const left = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate() + 1;
    const n = Math.min(left, days - at);
    months.push({ day, at, days: n });
    at += n;
  }
  return months;
}

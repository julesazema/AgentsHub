// The roadmap as a calendar: a board's cards as bars from their start to their
// target date, milestones on their due date, iterations where cards have only
// those. Cards move by dragging (their dates change on GitHub), stretch by their
// end, and come from or go back to the tray of the unplanned ones.

import { ChevronLeft, ChevronRight, Flag } from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties, type DragEvent, type PointerEvent } from "react";
import { showToast } from "../actions";
import { githubSetDates } from "../daemon";
import type { GhItem, GhMilestone, GhProject } from "../protocol";
import { Avatar } from "./Avatar";

// ---- days, as `YYYY-MM-DD` in local time ---------------------------------

function parse(day: string): Date {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

function format(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function addDays(day: string, n: number): string {
  const d = parse(day);
  d.setDate(d.getDate() + n);
  return format(d);
}

function daysBetween(a: string, b: string): number {
  return Math.round((parse(b).getTime() - parse(a).getTime()) / 86_400_000);
}

/** The Monday on or before `day`. */
function weekStart(day: string): string {
  return addDays(day, -((parse(day).getDay() + 6) % 7));
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// ---- what the calendar shows ----------------------------------------------

interface Entry {
  key: string;
  start: string;
  end: string;
  item?: GhItem;
  /** Its column's color. */
  color: string;
  milestone?: GhMilestone;
  /** Placed by its iteration (no dates of its own): not moved here. */
  iteration?: string;
}

interface Segment {
  entry: Entry;
  /** Columns in the week, 0 to 6. */
  from: number;
  to: number;
  lane: number;
  /** It goes on before or after this week. */
  before: boolean;
  after: boolean;
}

/** The entries' parts within the week of `monday`, each on the first lane free. */
function layWeek(entries: Entry[], monday: string): Segment[] {
  const sunday = addDays(monday, 6);
  const parts = entries
    .filter((e) => e.start <= sunday && e.end >= monday)
    .map((entry) => ({
      entry,
      from: Math.max(0, daysBetween(monday, entry.start)),
      to: Math.min(6, daysBetween(monday, entry.end)),
      before: entry.start < monday,
      after: entry.end > sunday,
    }))
    // Milestones first, then the earliest, then the longest.
    .sort((a, b) => Number(!a.entry.milestone) - Number(!b.entry.milestone) || a.from - b.from || b.to - a.to);
  const lanes: number[] = [];
  return parts.map((p) => {
    let lane = lanes.findIndex((busyTo) => busyTo < p.from);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = p.to;
    return { ...p, lane };
  });
}

type Dates = { start: string | null; end: string | null };

/** What a drag carries: the card, and the day of it that was grabbed. */
type Drag = { key: string; grab: number };

export function GitHubCalendar({
  board,
  milestones,
  colors,
  viewer,
  onlyMine,
  editable,
  onOpen,
}: {
  board: GhProject;
  milestones: GhMilestone[];
  /** Column name → its color. */
  colors: (column: string) => string;
  viewer: string;
  onlyMine: boolean;
  /** Cards may be moved (not on the phone: no dragging there). */
  editable: boolean;
  onOpen: (item: GhItem) => void;
}) {
  const today = format(new Date());
  const [month, setMonth] = useState(() => today.slice(0, 7));
  // Dates set here, shown until the board is read again.
  const [moved, setMoved] = useState<Map<string, Dates>>(new Map());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [stretch, setStretch] = useState<{ key: string; end: string } | null>(null);
  useEffect(() => setMoved(new Map()), [board]);

  const plannable = Boolean(board.id && (board.start_field || board.end_field));
  const mine = (item: GhItem) => item.assignees?.includes(viewer) ?? false;
  const items = board.columns.flatMap((c) =>
    c.items.filter((i) => !onlyMine || mine(i)).map((item) => ({ item, column: c.name })),
  );
  const datesOf = (item: GhItem): Dates => (item.id && moved.get(item.id)) || { start: item.start ?? null, end: item.end ?? null };

  const { entries, unplanned } = useMemo(() => {
    const entries: Entry[] = [];
    const unplanned: { item: GhItem; column: string }[] = [];
    for (const { item, column } of items) {
      const { start, end } = datesOf(item);
      const key = item.id ?? `${column}|${item.number}|${item.title}`;
      if (start || end) {
        let [a, b] = [start ?? end!, end ?? start!];
        if (a > b) [a, b] = [b, a];
        entries.push({ key, start: a, end: b, item, color: colors(column) });
      } else if (item.iteration) {
        const it = item.iteration;
        entries.push({
          key,
          start: it.start,
          end: addDays(it.start, Math.max(1, it.duration) - 1),
          item,
          color: colors(column),
          iteration: it.title,
        });
      } else unplanned.push({ item, column });
    }
    for (const m of milestones) {
      if (m.due_on) entries.push({ key: `m|${m.url}`, start: m.due_on.slice(0, 10), end: m.due_on.slice(0, 10), color: "", milestone: m });
    }
    return { entries, unplanned };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, milestones, moved, onlyMine, viewer]);

  // The weeks of the month, Monday first.
  const first = `${month}-01`;
  const weeks: string[] = [];
  for (let w = weekStart(first); w.slice(0, 7) <= month || weeks.length === 0; w = addDays(w, 7)) {
    weeks.push(w);
    if (addDays(w, 7).slice(0, 7) > month) break;
  }
  const shift = (n: number) => {
    const d = parse(first);
    d.setMonth(d.getMonth() + n);
    setMonth(format(d).slice(0, 7));
  };

  /** Sets a card's dates: here at once, then on GitHub (put back if that fails). */
  const plan = (item: GhItem, dates: Dates) => {
    if (!item.id || !board.id) return;
    const id = item.id;
    const before = datesOf(item);
    setMoved((m) => new Map(m).set(id, dates));
    // A board with one date field keeps the end only.
    const single = !board.start_field;
    githubSetDates({
      project: board.id,
      item: id,
      start_field: board.start_field?.id ?? null,
      start: single ? null : dates.start,
      end_field: board.end_field?.id ?? null,
      end: dates.end,
    }).catch((e) => {
      setMoved((m) => new Map(m).set(id, before));
      showToast(e instanceof Error ? e.message : String(e));
    });
  };

  const byKey = new Map(entries.map((e) => [e.key, e]));
  const trayItem = (key: string) => unplanned.find((u) => (u.item.id ?? "") === key)?.item;

  const dropOn = (day: string) => {
    if (!drag) return;
    const entry = byKey.get(drag.key);
    if (entry?.item) {
      const length = daysBetween(entry.start, entry.end);
      const start = addDays(day, -drag.grab);
      plan(entry.item, { start, end: addDays(start, length) });
    } else {
      const item = trayItem(drag.key);
      if (item) plan(item, { start: day, end: day });
    }
    setDrag(null);
    setOver(null);
  };

  const dayCell = (day: string) => ({
    "data-day": day,
    onDragOver: (e: DragEvent) => {
      if (!drag) return;
      e.preventDefault();
      setOver(day);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      dropOn(day);
    },
  });

  // Stretching a bar by its end: the day under the pointer becomes its end.
  const stretchFrom = (e: PointerEvent, entry: Entry) => {
    if (!entry.item) return;
    e.preventDefault();
    e.stopPropagation();
    const item = entry.item;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    let end = entry.end;
    const move = (ev: globalThis.PointerEvent) => {
      const cell = document
        .elementsFromPoint(ev.clientX, ev.clientY)
        .find((el) => el instanceof HTMLElement && el.dataset.day) as HTMLElement | undefined;
      const day = cell?.dataset.day;
      if (day && day >= entry.start) {
        end = day;
        setStretch({ key: entry.key, end: day });
      }
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      setStretch(null);
      if (end !== entry.end) plan(item, { start: entry.start, end });
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  };

  const label = parse(first).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return (
    <div className={`gh-cal${drag ? " dragging" : ""}`}>
      <div className="gh-cal-head">
        <button className="icon-button" aria-label="Previous month" onClick={() => shift(-1)}>
          <ChevronLeft size={16} />
        </button>
        <strong className="gh-cal-month">{label}</strong>
        <button className="icon-button" aria-label="Next month" onClick={() => shift(1)}>
          <ChevronRight size={16} />
        </button>
        {month !== today.slice(0, 7) && (
          <button className="small-button" onClick={() => setMonth(today.slice(0, 7))}>
            Today
          </button>
        )}
        <span className="gh-cal-hint gh-muted">
          {!plannable
            ? "This board has no date field: add Start date and Target date on GitHub to plan cards here."
            : editable
              ? "Drag a card to a day, stretch it by its end, drop it on the tray to unplan it."
              : null}
        </span>
      </div>
      <div className="gh-cal-body">
        <div className="gh-cal-grid">
          <div className="gh-cal-weekdays">
            {WEEKDAYS.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          {weeks.map((monday) => {
            const segments = layWeek(
              entries.map((e) => (stretch?.key === e.key ? { ...e, end: stretch.end } : e)),
              monday,
            );
            const lanes = segments.reduce((n, s) => Math.max(n, s.lane + 1), 0);
            return (
              <div key={monday} className="gh-cal-week" style={{ minHeight: 34 + lanes * 25 + 8 }}>
                <div className="gh-cal-days">
                  {Array.from({ length: 7 }, (_, i) => {
                    const day = addDays(monday, i);
                    const classes = [
                      "gh-cal-day",
                      day.slice(0, 7) !== month && "outside",
                      day === today && "today",
                      over === day && "over",
                      i >= 5 && "weekend",
                    ]
                      .filter(Boolean)
                      .join(" ");
                    return (
                      <div key={day} className={classes} {...dayCell(day)}>
                        <span className="gh-cal-date">{parse(day).getDate()}</span>
                      </div>
                    );
                  })}
                </div>
                <div className="gh-cal-bars">
                  {segments.map((s) => (
                    <Bar
                      key={s.entry.key}
                      segment={s}
                      faces={board.avatars}
                      viewer={viewer}
                      movable={editable && plannable && !s.entry.milestone && !s.entry.iteration && Boolean(s.entry.item?.id)}
                      onOpen={onOpen}
                      onDragStart={(e) => {
                        const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                        const column = Math.min(6, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * 7)));
                        const grab = daysBetween(s.entry.start, addDays(monday, column));
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", s.entry.key);
                        setDrag({ key: s.entry.key, grab });
                      }}
                      onDragEnd={() => {
                        setDrag(null);
                        setOver(null);
                      }}
                      onStretch={(e) => stretchFrom(e, s.entry)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        {editable && plannable && (
          <aside
            className={`gh-cal-tray${drag && byKey.has(drag.key) ? " target" : ""}`}
            onDragOver={(e) => {
              if (drag && byKey.get(drag.key)?.item) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const item = drag && byKey.get(drag.key)?.item;
              if (item) plan(item, { start: null, end: null });
              setDrag(null);
              setOver(null);
            }}
          >
            <h3>
              Not planned <span className="gh-muted">{unplanned.length}</span>
            </h3>
            {unplanned.length === 0 && <span className="gh-muted">Every card has its dates.</span>}
            {unplanned.slice(0, 60).map(({ item, column }) => (
              <div
                key={item.id ?? item.title}
                className="gh-card link gh-cal-card"
                draggable={Boolean(item.id)}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", item.id ?? "");
                  setDrag({ key: item.id ?? "", grab: 0 });
                }}
                onDragEnd={() => {
                  setDrag(null);
                  setOver(null);
                }}
                onClick={() => onOpen(item)}
              >
                <span className="gh-cal-card-top">
                  <span className="gh-dot" style={{ background: colors(column) }} />
                  <span className="gh-muted">
                    {item.kind === "draft" ? "Draft" : `${item.kind === "pull" ? "PR " : ""}#${item.number}`} · {column}
                  </span>
                </span>
                <span>{item.title}</span>
              </div>
            ))}
            {unplanned.length > 60 && <span className="gh-muted">and {unplanned.length - 60} more</span>}
          </aside>
        )}
      </div>
    </div>
  );
}

function Bar({
  segment,
  faces,
  viewer,
  movable,
  onOpen,
  onDragStart,
  onDragEnd,
  onStretch,
}: {
  segment: Segment;
  faces?: Record<string, string>;
  viewer: string;
  movable: boolean;
  onOpen: (item: GhItem) => void;
  onDragStart: (e: DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
  onStretch: (e: PointerEvent) => void;
}) {
  const { entry, from, to, lane, before, after } = segment;
  const style = { gridColumn: `${from + 1} / ${to + 2}`, gridRow: lane + 1, "--bar": entry.color } as CSSProperties;
  if (entry.milestone) {
    const m = entry.milestone;
    return (
      <a
        className="gh-cal-bar milestone"
        style={style}
        href={m.url}
        target="_blank"
        rel="noreferrer noopener"
        title={`${m.title}: due, ${m.closed} of ${m.open + m.closed} closed`}
      >
        <Flag size={12} />
        <span className="gh-cal-bar-text">{m.title}</span>
      </a>
    );
  }
  const item = entry.item!;
  const who = item.assignees ?? [];
  const face = who.includes(viewer) ? viewer : who[0];
  const classes = [
    "gh-cal-bar",
    before && "before",
    after && "after",
    entry.iteration && "iteration",
    item.state && item.state !== "OPEN" && "closed",
    movable && "movable",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className={classes}
      style={style}
      draggable={movable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={() => onOpen(item)}
      title={[
        `${item.kind === "draft" ? "Draft" : `#${item.number}`} ${item.title}`,
        entry.iteration ? `${entry.iteration} (its iteration)` : `${entry.start} → ${entry.end}`,
        who.length > 0 && `Assigned to ${who.join(", ")}`,
      ]
        .filter(Boolean)
        .join("\n")}
    >
      {face && <Avatar login={face} url={faces?.[face]} size={16} />}
      <span className="gh-cal-bar-text">
        {item.number !== null && <span className="gh-cal-bar-number">#{item.number}</span>} {item.title}
      </span>
      {movable && !after && <span className="gh-cal-stretch" onPointerDown={onStretch} title="Stretch to change its end" />}
    </div>
  );
}

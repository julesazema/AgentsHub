// The roadmap as a timeline: one line per card under its milestone (or status), a bar from
// its start to its target date (the issue's own fields, else the board's) on one long axis of
// days. It scrolls both ways, the titles and the days staying in view. Bars move and stretch
// by dragging (their dates change on GitHub); dates are drawn on the line of a card without any.

import { ChevronDown, ChevronLeft, ChevronRight, Flag, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { showToast } from "../actions";
import { githubSetDates } from "../daemon";
import {
  addDays,
  daysBetween,
  dragSpan,
  formatDay,
  monthsOf,
  parseDay,
  timelineRange,
  type DragMode,
  type Span,
} from "../githubTimeline";
import { kept } from "../kept";
import type { GhItem, GhMilestone, GhProject } from "../protocol";
import { Avatar } from "./Avatar";

type Dates = { start: string | null; end: string | null };

interface Row {
  key: string;
  item: GhItem;
  column: string;
  /** Where its bar is (none: not planned). */
  span: Span | null;
  /** Placed by its iteration (no dates of its own): not moved here. */
  iteration?: string;
}

interface Group {
  name: string;
  color: string;
  milestone?: GhMilestone;
  rows: Row[];
}

type GroupBy = "milestone" | "status";

/** Timelines group by milestone unless set otherwise, by board (kept across restarts). */
const grouping = kept<GroupBy>("pastre.githubCalendarGroup", ["milestone", "status"]);

type Zoom = "weeks" | "months";
const zooms = kept<Zoom>("pastre.githubTimelineZoom", ["weeks", "months"]);
/** A day's width in pixels. */
const DAY_WIDTH: Record<Zoom, number> = { weeks: 34, months: 12 };

/** Width of the titles' column (on the phone, titles go above their bars). */
const TITLES = 280;

/** Milestones' colors, in their order (none of teal, kept for what is yours). */
const MILESTONE_COLORS = ["#7aa2f7", "#bb9af7", "#ff9e64", "#9ece6a", "#e0af68", "#f7768e", "#7dcfff", "#c0caf5"];
const NO_MILESTONE = "No milestone";

function short(day: string): string {
  return parseDay(day).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function spanText({ start, end }: Span): string {
  return start === end ? short(start) : `${short(start)} → ${short(end)}`;
}

const isDone = (item: GhItem) => Boolean(item.state && item.state !== "OPEN");

export function GitHubTimeline({
  board,
  milestones,
  colors,
  viewer,
  onlyMine,
  phone,
  onOpen,
}: {
  board: GhProject;
  milestones: GhMilestone[];
  /** Column name → its color. */
  colors: (column: string) => string;
  viewer: string;
  onlyMine: boolean;
  /** Titles above the bars, and read only: no dragging there. */
  phone: boolean;
  onOpen: (item: GhItem) => void;
}) {
  const today = formatDay(new Date());
  const [zoom, setZoomState] = useState<Zoom>(() => zooms.get(board.url) ?? "weeks");
  const [groupBy, setGroupByState] = useState<GroupBy>(() => grouping.get(board.url) ?? "milestone");
  // Groups folded or unfolded by hand; the others show unless all in them is done.
  const [folds, setFolds] = useState<Map<string, boolean>>(new Map());
  // Dates set here, shown until the board is read again.
  const [moved, setMoved] = useState<Map<string, Dates>>(new Map());
  // The bar being dragged, where it would land.
  const [live, setLive] = useState<{ key: string; span: Span } | null>(null);
  useEffect(() => setMoved(new Map()), [board]);
  const setZoom = (z: Zoom) => {
    zooms.set(board.url, z);
    setZoomState(z);
  };
  const setGroupBy = (g: GroupBy) => {
    grouping.set(board.url, g);
    setGroupByState(g);
    setFolds(new Map());
  };

  /** Where a card's dates are written: its issue's own fields, else the board's. */
  const route = (item: GhItem) => {
    if (item.issue_id && (board.issue_start_field || board.issue_end_field))
      return { issue: item.issue_id, start: board.issue_start_field, end: board.issue_end_field };
    if (board.id && (board.start_field || board.end_field))
      return { issue: null, start: board.start_field, end: board.end_field };
    return null;
  };
  const plannable = Boolean(
    board.issue_end_field || board.issue_start_field || (board.id && (board.start_field || board.end_field)),
  );
  const datesOf = (item: GhItem): Dates =>
    (item.id && moved.get(item.id)) || { start: item.start ?? null, end: item.end ?? null };

  const groups = useMemo(() => {
    const rows = board.columns.flatMap((c) =>
      c.items
        .filter((i) => !onlyMine || i.assignees?.includes(viewer))
        .map((item): Row => {
          const row = { key: item.id ?? `${c.name}|${item.number}|${item.title}`, item, column: c.name };
          const { start, end } = datesOf(item);
          if (start || end) {
            const [a, b] = [start ?? end!, end ?? start!];
            return { ...row, span: a <= b ? { start: a, end: b } : { start: b, end: a } };
          }
          const it = item.iteration;
          if (!it) return { ...row, span: null };
          const last = addDays(it.start, Math.max(1, it.duration) - 1);
          return { ...row, span: { start: it.start, end: last }, iteration: it.title };
        }),
    );
    let list: Group[];
    if (groupBy === "status") {
      list = board.columns.map((c) => ({ name: c.name, color: colors(c.name), rows: [] }));
    } else {
      // Milestones by due date (the open ones, as the roadmap lists them), then the others cards name, then none.
      const names = milestones.map((m) => m.title);
      for (const { item } of rows) if (item.milestone && !names.includes(item.milestone)) names.push(item.milestone);
      list = names.map((name, i) => ({
        name,
        color: MILESTONE_COLORS[i % MILESTONE_COLORS.length],
        milestone: milestones.find((m) => m.title === name),
        rows: [],
      }));
      list.push({ name: NO_MILESTONE, color: "var(--muted)", rows: [] });
    }
    const byName = new Map(list.map((g) => [g.name, g]));
    for (const row of rows) byName.get(groupBy === "status" ? row.column : (row.item.milestone ?? NO_MILESTONE))?.rows.push(row);
    // The earliest first, then the one that ends first; those without dates last.
    const order = (r: Row) => (r.span ? `${r.span.start}${r.span.end}` : "9999");
    for (const g of list) g.rows.sort((a, b) => order(a).localeCompare(order(b)));
    return list.filter((g) => g.rows.length > 0 || g.milestone?.due_on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, milestones, moved, onlyMine, viewer, groupBy]);

  const dues = milestones.filter((m) => m.due_on).map((m) => ({ m, day: m.due_on!.slice(0, 10) }));
  const { start: origin, days } = useMemo(
    () =>
      timelineRange(
        [...groups.flatMap((g) => g.rows.flatMap((r) => r.span ?? [])), ...dues.map(({ day }) => ({ start: day, end: day }))],
        today,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groups, milestones, today],
  );
  const width = DAY_WIDTH[zoom];
  const titles = phone ? 0 : TITLES;
  const xOf = (day: string) => daysBetween(origin, day) * width;

  // ---- scrolling ----------------------------------------------------------

  const box = useRef<HTMLDivElement>(null);
  /** What the axis was drawn with and how far it was scrolled, to stay on the same days when it changes. */
  const drawn = useRef<{ origin: string; width: number; at: number } | null>(null);
  const scrollTo = (day: string, smooth = true) => {
    const el = box.current;
    if (el) el.scrollTo({ left: xOf(day) - (el.clientWidth - titles) / 3, behavior: smooth ? "smooth" : "auto" });
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const was = drawn.current;
    if (was) {
      const middle = (el.clientWidth - titles) / 2;
      el.scrollLeft = (daysBetween(origin, was.origin) + (was.at + middle) / was.width) * width - middle;
    } else scrollTo(today, false);
    drawn.current = { origin, width, at: el.scrollLeft };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin, width]);
  const page = (way: number) => {
    const el = box.current;
    el?.scrollBy({ left: way * (el.clientWidth - titles) * 0.7, behavior: "smooth" });
  };

  // ---- planning -----------------------------------------------------------

  /** Sets a card's dates: here at once, then on GitHub (put back if that fails). */
  const plan = (item: GhItem, span: Span | null) => {
    const to = route(item);
    if (!item.id || !to) return;
    const id = item.id;
    const before = datesOf(item);
    // With one date field, that one only.
    const dates = { start: to.start && span ? span.start : null, end: to.end && span ? span.end : null };
    setMoved((m) => new Map(m).set(id, dates));
    githubSetDates({
      issue: to.issue,
      project: board.id ?? "",
      item: id,
      start_field: to.start?.id ?? null,
      start: dates.start,
      end_field: to.end?.id ?? null,
      end: dates.end,
    }).catch((e) => {
      setMoved((m) => new Map(m).set(id, before));
      showToast(e instanceof Error ? e.message : String(e));
    });
  };

  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  /** A drag just ended on a bar: the click that follows does not open it. */
  const dragged = useRef(false);

  /** Follows the pointer until it is released: the bar moves by whole days, the axis scrolls at its edges. */
  const drag = (e: PointerEvent, row: Row, from: Span, mode: DragMode) => {
    const el = box.current;
    if (e.button !== 0 || !el) return;
    e.preventDefault();
    e.stopPropagation();
    stopDrag.current?.();
    dragged.current = false;
    const x0 = e.clientX + el.scrollLeft;
    let x = e.clientX;
    let span = from;
    let frame = 0;
    const follow = () => {
      const dx = x + el.scrollLeft - x0;
      if (!dragged.current && Math.abs(dx) < 4) return;
      dragged.current = true;
      span = dragSpan(from, mode, Math.round(dx / width));
      setLive((l) => (l?.span.start === span.start && l.span.end === span.end ? l : { key: row.key, span }));
    };
    const edge = () => {
      const { left, right } = el.getBoundingClientRect();
      const by = x > right - 40 ? 8 : x < left + titles + 40 ? -8 : 0;
      if (by && dragged.current) {
        el.scrollLeft += by;
        follow();
      }
      frame = requestAnimationFrame(edge);
    };
    const onMove = (ev: globalThis.PointerEvent) => {
      x = ev.clientX;
      follow();
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", onKey, true);
      stopDrag.current = null;
      setLive(null);
    };
    const onUp = () => {
      stop();
      if (mode === "draw" || span.start !== from.start || span.end !== from.end) plan(row.item, span);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopPropagation();
      stop();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", onKey, true);
    stopDrag.current = stop;
    if (mode === "draw") setLive({ key: row.key, span });
    frame = requestAnimationFrame(edge);
  };

  const months = useMemo(() => monthsOf(origin, days), [origin, days]);
  const isFolded = (g: Group) => folds.get(g.name) ?? (g.rows.length > 0 && g.rows.every((r) => isDone(r.item)));
  const flag = (m: GhMilestone, day: string, color?: string) => (
    <a
      key={m.url}
      className="gh-tl-flag"
      style={{ left: xOf(day), "--bar": color ?? "#a371f7" } as CSSProperties}
      href={m.url}
      target="_blank"
      rel="noreferrer noopener"
      title={`${m.title}: due ${short(day)}, ${m.closed} of ${m.open + m.closed} closed`}
    >
      <Flag size={12} />
      {color ? short(day) : m.title}
    </a>
  );

  return (
    <div className="gh-tl-view">
      <div className="gh-tl-tools">
        <button className="icon-button" aria-label="Earlier" title="Earlier" onClick={() => page(-1)}>
          <ChevronLeft size={16} />
        </button>
        <button className="small-button" onClick={() => scrollTo(today)}>
          Today
        </button>
        <button className="icon-button" aria-label="Later" title="Later" onClick={() => page(1)}>
          <ChevronRight size={16} />
        </button>
        <span className="gh-segmented" role="group" aria-label="Scale">
          {(["weeks", "months"] as const).map((z) => (
            <button key={z} className={zoom === z ? "on" : ""} aria-pressed={zoom === z} onClick={() => setZoom(z)}>
              {z === "weeks" ? "Weeks" : "Months"}
            </button>
          ))}
        </span>
        <span className="gh-segmented" role="group" aria-label="Group the cards by">
          {(["milestone", "status"] as const).map((g) => (
            <button key={g} className={groupBy === g ? "on" : ""} aria-pressed={groupBy === g} onClick={() => setGroupBy(g)}>
              {g === "milestone" ? "Milestone" : "Status"}
            </button>
          ))}
        </span>
        {!phone && (
          <span className="gh-tl-hint gh-muted">
            {plannable
              ? "Drag a bar to move it, its ends to stretch it; draw on an empty line to plan its card."
              : "No date fields here: add Start date and Target date to the issues (or the board) on GitHub to plan cards."}
          </span>
        )}
      </div>
      <div
        ref={box}
        className={`gh-tl ${zoom}${live ? " dragging" : ""}`}
        onScroll={(e) => {
          if (drawn.current) drawn.current.at = e.currentTarget.scrollLeft;
        }}
        style={{ "--day": `${width}px`, "--titles": `${titles}px` } as CSSProperties}
      >
        <div className="gh-tl-inner" style={{ width: titles + days * width }}>
          <div className="gh-tl-head">
            <div className="gh-tl-corner" />
            <div className="gh-tl-axis">
              {months.map((m) => (
                <span key={m.day} className="gh-tl-month" style={{ left: m.at * width, width: m.days * width }}>
                  <span>{parseDay(m.day).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</span>
                </span>
              ))}
              {Array.from({ length: zoom === "weeks" ? days : days / 7 }, (_, i) => {
                const at = zoom === "weeks" ? i : i * 7;
                const day = addDays(origin, at);
                const date = parseDay(day);
                return (
                  <span key={day} className={`gh-tl-date${day === today ? " today" : ""}`} style={{ left: at * width }}>
                    {zoom === "weeks" && date.toLocaleDateString(undefined, { weekday: "narrow" })} <b>{date.getDate()}</b>
                  </span>
                );
              })}
            </div>
          </div>
          <div className="gh-tl-days" aria-hidden="true" />
          <div className="gh-tl-today" style={{ left: titles + xOf(today) + width / 2 }} aria-hidden="true" />
          {groupBy === "status" && dues.length > 0 && (
            <div className="gh-tl-group">
              <div className="gh-tl-cell">
                <Flag size={13} />
                <strong>Milestones</strong>
              </div>
              <div className="gh-tl-track">{dues.map(({ m, day }) => flag(m, day))}</div>
            </div>
          )}
          {groups.map((g) => {
            const folded = isFolded(g);
            return (
              <section key={g.name} aria-label={g.name} style={{ "--bar": g.color } as CSSProperties}>
                <div className="gh-tl-group">
                  <button
                    className="gh-tl-cell"
                    aria-expanded={!folded}
                    onClick={() => setFolds((f) => new Map(f).set(g.name, !folded))}
                  >
                    {folded ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    <span className="gh-dot" style={{ background: g.color }} />
                    <strong>{g.name}</strong>
                    <span className="gh-muted">{g.rows.length}</span>
                  </button>
                  <div className="gh-tl-track">
                    {g.milestone?.due_on && flag(g.milestone, g.milestone.due_on.slice(0, 10), g.color)}
                  </div>
                </div>
                {!folded &&
                  g.rows.map((r) => {
                    const to = r.item.id ? route(r.item) : null;
                    return (
                      <TimelineRow
                        key={r.key}
                        row={r}
                        span={live?.key === r.key ? live.span : r.span}
                        dragging={live?.key === r.key}
                        movable={!phone && !r.iteration && Boolean(to)}
                        stretchable={Boolean(to?.start && to.end)}
                        note={groupBy === "status" ? (r.item.milestone ?? "") : r.column}
                        faces={board.avatars}
                        viewer={viewer}
                        x={xOf}
                        width={width}
                        onOpen={() => {
                          if (!dragged.current) onOpen(r.item);
                          dragged.current = false;
                        }}
                        onTitle={() => onOpen(r.item)}
                        onDrag={(e, mode) => r.span && drag(e, r, r.span, mode)}
                        onDraw={(e, x) => {
                          const day = addDays(origin, Math.floor(x / width));
                          drag(e, r, { start: day, end: day }, to?.start && to.end ? "draw" : "move");
                        }}
                        onShow={() => r.span && scrollTo(r.span.start)}
                        onClear={() => plan(r.item, null)}
                      />
                    );
                  })}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** A card's line: its title, which stays in view, and its bar on the days. */
function TimelineRow({
  row: { item, span: planned, iteration },
  span,
  dragging,
  movable,
  stretchable,
  note,
  faces,
  viewer,
  x,
  width,
  onOpen,
  onTitle,
  onDrag,
  onDraw,
  onShow,
  onClear,
}: {
  row: Row;
  /** Where the bar is now (it follows a drag). */
  span: Span | null;
  dragging: boolean;
  movable: boolean;
  stretchable: boolean;
  /** What the groups do not say: its status, or its milestone. */
  note: string;
  faces?: Record<string, string>;
  viewer: string;
  x: (day: string) => number;
  width: number;
  onOpen: () => void;
  onTitle: () => void;
  onDrag: (e: PointerEvent, mode: DragMode) => void;
  /** `x`: where the empty line was pressed. */
  onDraw: (e: PointerEvent, x: number) => void;
  onShow: () => void;
  onClear: () => void;
}) {
  const who = item.assignees ?? [];
  const face = who.includes(viewer) ? viewer : who[0];
  const left = span ? x(span.start) : 0;
  const length = span ? (daysBetween(span.start, span.end) + 1) * width : 0;
  const lead = Math.min(20, length);
  const number = item.number === null ? "Draft" : `#${item.number}`;
  const title = [
    `${number} ${item.title}`,
    span && (iteration ? `${iteration} (its iteration)` : spanText(span)),
    item.milestone && `Milestone ${item.milestone}`,
    who.length > 0 && `Assigned to ${who.join(", ")}`,
  ]
    .filter(Boolean)
    .join("\n");
  const classes = ["gh-tl-bar", iteration && "iteration", isDone(item) && "done", movable && "movable", dragging && "live"];
  return (
    <div className="gh-tl-row">
      <div className="gh-tl-cell">
        {face ? <Avatar login={face} url={faces?.[face]} size={18} /> : <span className="gh-tl-nobody" title="Not assigned" />}
        <button className={`gh-tl-title${isDone(item) ? " done" : ""}`} title={title} onClick={onTitle}>
          <span className="gh-muted">{number}</span> {item.title}
        </button>
        {movable && planned && (
          <button className="gh-tl-clear" aria-label={`Clear the dates of ${number}`} title="Clear its dates" onClick={onClear}>
            <X size={13} />
          </button>
        )}
      </div>
      <div
        className={`gh-tl-track${movable && !planned ? " empty" : ""}`}
        onPointerDown={(e) => {
          if (movable && !planned) onDraw(e, e.clientX - e.currentTarget.getBoundingClientRect().left);
        }}
      >
        {span ? (
          <>
            {/* Behind the bar; out of view, the one on its side stays at the edge and leads to it. */}
            {(["left", "right"] as const).map((side) => (
              <div key={side} className="gh-tl-lead-line">
                <span style={{ width: side === "left" ? left + length - lead : left }} />
                <button className={`gh-tl-lead ${side}`} style={{ width: lead }} tabIndex={-1} title={title} aria-label={`Show ${number}`} onClick={onShow}>
                  {side === "left" ? <ChevronLeft size={13} /> : <ChevronRight size={13} />}
                </button>
              </div>
            ))}
            <div
              className={classes.filter(Boolean).join(" ")}
              style={{ left, width: length }}
              title={dragging ? undefined : title}
              onPointerDown={movable ? (e) => onDrag(e, "move") : undefined}
              onClick={onOpen}
            >
              <span className="gh-tl-note">{dragging ? spanText(span) : note}</span>
              {movable && stretchable && (
                <>
                  <span className="gh-tl-end left" onPointerDown={(e) => onDrag(e, "start")} />
                  <span className="gh-tl-end right" onPointerDown={(e) => onDrag(e, "end")} />
                </>
              )}
            </div>
          </>
        ) : (
          <span className="gh-tl-unplanned">Not planned</span>
        )}
      </div>
    </div>
  );
}

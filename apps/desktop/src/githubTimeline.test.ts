// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, daysBetween, dragSpan, monthsOf, timelineRange, weekStart } from "./githubTimeline.ts";

const span = { start: "2026-12-14", end: "2026-12-18" };

test("days cross months, years and clock changes", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(daysBetween("2026-03-01", "2026-04-01"), 31);
  assert.equal(daysBetween("2026-10-01", "2026-11-01"), 31);
  assert.equal(weekStart("2026-12-20"), "2026-12-14");
});

test("a bar moves whole, or by one side that stops at the other", () => {
  assert.deepEqual(dragSpan(span, "move", -3), { start: "2026-12-11", end: "2026-12-15" });
  assert.deepEqual(dragSpan(span, "start", 2), { start: "2026-12-16", end: "2026-12-18" });
  assert.deepEqual(dragSpan(span, "start", 20), { start: "2026-12-18", end: "2026-12-18" });
  assert.deepEqual(dragSpan(span, "end", -20), { start: "2026-12-14", end: "2026-12-14" });
});

test("dates are drawn either way from the day pressed", () => {
  const day = { start: "2026-12-14", end: "2026-12-14" };
  assert.deepEqual(dragSpan(day, "draw", 0), day);
  assert.deepEqual(dragSpan(day, "draw", 3), { start: "2026-12-14", end: "2026-12-17" });
  assert.deepEqual(dragSpan(day, "draw", -3), { start: "2026-12-11", end: "2026-12-14" });
});

test("the range covers the cards and today in whole weeks, whatever a wrong year says", () => {
  const { start, days } = timelineRange([{ start: "2026-11-01", end: "2027-02-10" }], "2026-12-18");
  assert.equal(weekStart(start), start);
  assert.equal(days % 7, 0);
  assert.ok(start < "2026-11-01" && addDays(start, days) > "2027-02-10");
  assert.ok(timelineRange([{ start: "2026-12-01", end: "2062-12-01" }], "2026-12-18").days < 1000);
});

test("months cut at the range's ends", () => {
  assert.deepEqual(monthsOf("2026-11-23", 42), [
    { day: "2026-11-23", at: 0, days: 8 },
    { day: "2026-12-01", at: 8, days: 31 },
    { day: "2027-01-01", at: 39, days: 3 },
  ]);
});

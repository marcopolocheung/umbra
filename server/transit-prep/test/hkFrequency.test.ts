import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { headwayMinutesAt, parseFrequencyTable } from "../src/regions/hk/frequency";
import { parseLrSchedule } from "../src/regions/hk/lrSchedule";

// The Average Train Frequency table and its footnotes as MTR's page printed
// them on 2026-12-05 (HKT), and one Light Rail route's schedule table.
const fixture = (name: string): string => readFileSync(join(import.meta.dirname, "fixtures", "hk", name), "utf8");
const sections = parseFrequencyTable(fixture("train_service_index.table.html.txt"));
const sec = (line: string, dayType: "weekday" | "saturday" | "sunday", hour: number): number | null => {
  const minutes = headwayMinutesAt(sections, line, dayType, hour);
  return minutes === null ? null : Math.round(minutes * 60);
};

test("every heavy-rail line and Light Rail route has a section", () => {
  const lines = new Set(sections.map((section) => section.line));
  for (const code of ["AEL", "DRL", "EAL", "ISL", "KTL", "SIL", "TCL", "TKL", "TML", "TWL"]) assert.ok(lines.has(code), code);
  for (const route of ["505", "507", "610", "614", "614P", "615", "615P", "705", "706", "751", "761P"]) {
    assert.ok(lines.has(route), route);
  }
});

test("Island Line: 1.9 min at the weekday morning peak, the 2.8-5 midpoint on Saturday afternoon", () => {
  assert.equal(sec("ISL", "weekday", 8), 114);
  assert.equal(sec("ISL", "saturday", 14), 234);
});

test("the Airport Express runs every 10 min all day, and the footnote's 12 early and late", () => {
  for (const dayType of ["weekday", "saturday", "sunday"] as const) {
    for (let hour = 7; hour < 23; hour += 1) assert.equal(sec("AEL", dayType, hour), 600);
    // The footnote names the Airport Express among the lines running "up to
    // 12 minutes" early and late.
    assert.equal(sec("AEL", dayType, 6), 720);
    assert.equal(sec("AEL", dayType, 24), 720);
  }
});

test("a cell's own 'For 07:00-10:15 only' limits it to hours 7 to 10", () => {
  const lohas = sections.find((section) => section.label === "North Point-LOHAS Park");
  assert.ok(lohas);
  assert.deepEqual(lohas.cells.saturday, { minutes: 6.7, window: { startMin: 420, endMin: 615 } });
  assert.equal(lohas.cells.sunday, null);
  // The weekday peaks carry no window on the page: 6.7 at both.
  assert.deepEqual(lohas.cells.amPeak, { minutes: 6.7 });
  // Through the line: Tseung Kwan O's NOP-TKO row (2.2-2.5, same window) runs
  // Saturdays 07:00-10:15, so hour 10 still takes it and hour 11 does not.
  assert.equal(sec("TKL", "saturday", 10), 141);
  assert.equal(sec("TKL", "saturday", 11), 225);
});

test("a line's headway is its first section with service at that hour", () => {
  // Tseung Kwan O: North Point-TKO (2.2-2.5) on Saturday morning, then
  // North Point-Po Lam (2.5-5) once that window closes.
  assert.equal(sec("TKL", "saturday", 9), 141);
  assert.equal(sec("TKL", "saturday", 12), 225);
  // "2.5 / 4" is the trunk's 2.5 — but at the weekday peak NOP-TKO comes first.
  assert.equal(sec("TKL", "weekday", 8), 132);
  // Weekday non-peak: NOP-TKO is "-", so Po Lam's 4.5-6.
  assert.equal(sec("TKL", "weekday", 13), 315);
});

test("Light Rail takes its route row, and 25 min early and late", () => {
  assert.equal(sec("505", "weekday", 8), 480);
  assert.equal(sec("505", "weekday", 6), 1500);
  assert.equal(sec("XYZ", "weekday", 8), null);
});

test("the Light Rail schedule maps each stop to its first and last trains", () => {
  const [route] = parseLrSchedule(fixture("schedule_index.505.html.txt"));
  assert.ok(route);
  assert.equal(route.route, "505");
  assert.deepEqual(route.destinations, ["Siu Hong", "Sam Shing"]);
  const samShing = route.rows.find((row) => row.stop === "Sam Shing");
  assert.deepEqual(samShing, { stop: "Sam Shing", first: [330, null], last: [70, null] });
  const mingKum = route.rows.find((row) => row.stop === "Ming Kum");
  assert.deepEqual(mingKum?.first, [null, 337]);
});

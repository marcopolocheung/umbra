/**
 * MTR's "Average Train Frequency" table → hourly headways.
 *
 * The table gives, per line or section, minutes between trains in five
 * columns: weekday morning peak, evening peak, non-peak, Saturday, Sunday and
 * public holidays. A cell is a number (`1.9`), a range (`3.6-5`, read as its
 * midpoint), a pair (`2.5 / 4`, read as the first, the trunk), or `-` (no
 * service). A cell may carry its own window, `(For 07:00-10:15 only)`.
 *
 * The page defines no clock times for "peak", so the mapping is ours and is
 * stated in the manifest: weekday hours 7-9 are the morning peak, 17-19 the
 * evening peak, every other service hour non-peak. Before 07:00 and from
 * 23:00 the footnote's maxima apply instead (`EARLY_LATE_MIN`).
 */

import type { DayType } from "../../model";
import { EARLY_BEFORE_HOUR, EARLY_LATE_MIN, LATE_FROM_HOUR, MTR_LINE_NAMES } from "./sources";

export type FreqColumn = "amPeak" | "pmPeak" | "nonPeak" | "saturday" | "sunday";
const COLUMNS: FreqColumn[] = ["amPeak", "pmPeak", "nonPeak", "saturday", "sunday"];

export interface FreqCell {
  minutes: number;
  /** Minutes after midnight, `[start, end)`, when the cell says "For HH:MM-HH:MM only". */
  window?: { startMin: number; endMin: number };
}

export interface FreqSection {
  /** MTR line code (`TKL`) or Light Rail route (`505`). */
  line: string;
  /** The row as printed: the line name, or a section such as `North Point-Po Lam`. */
  label: string;
  cells: Record<FreqColumn, FreqCell | null>;
}

const text = (html: string): string =>
  html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const clock = (hh: string, mm: string): number => Number(hh) * 60 + Number(mm);

export function parseCell(raw: string): FreqCell | null {
  let value = raw;
  let window: FreqCell["window"];
  const only = /\(For (\d{2}):(\d{2})-(\d{2}):(\d{2}) only\)/.exec(value);
  if (only) {
    window = { startMin: clock(only[1] as string, only[2] as string), endMin: clock(only[3] as string, only[4] as string) };
    value = value.replace(only[0], "");
  }
  value = value.trim();
  if (value === "" || value === "-" || value === "–") return null;
  let minutes: number;
  const pair = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(value);
  const range = /^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/.exec(value);
  if (pair) minutes = Number(pair[1]);
  else if (range) minutes = (Number(range[1]) + Number(range[2])) / 2;
  else if (/^\d+(?:\.\d+)?$/.test(value)) minutes = Number(value);
  else throw new Error(`unreadable frequency cell: ${raw}`);
  return window ? { minutes, window } : { minutes };
}

const LINE_BY_NAME = new Map(Object.entries(MTR_LINE_NAMES).map(([code, name]) => [name, code]));

/** Every section of the table, in the order printed. Throws on a row it cannot place. */
export function parseFrequencyTable(html: string): FreqSection[] {
  const start = html.indexOf("pulldownTable");
  const table = html.slice(start, html.indexOf("</table>", start));
  if (start < 0 || table.length === 0) throw new Error("no Average Train Frequency table");
  const sections: FreqSection[] = [];
  let current: string | null = null;
  for (const [, row] of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    if (/<th/i.test(row as string)) continue;
    const cells = [...(row as string).matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((match) => text(match[1] as string));
    if (cells.length !== 6) throw new Error(`frequency row with ${cells.length} cells: ${cells.join(" | ")}`);
    const label = (cells[0] as string).replace(/[~#*^]/g, "").trim();
    const values = cells.slice(1).map(parseCell);
    const record = Object.fromEntries(COLUMNS.map((column, index) => [column, values[index] ?? null])) as FreqSection["cells"];
    const lineCode = LINE_BY_NAME.get(label);
    const lrRoute = /^Route (\w+)$/.exec(label)?.[1];
    if (lineCode) current = lineCode;
    else if (label === "Light Rail") current = null;
    if (values.every((value) => value === null)) continue;
    const line = lrRoute ?? lineCode ?? current;
    if (!line) throw new Error(`frequency row ${label} belongs to no line`);
    sections.push({ line, label, cells: record });
  }
  return sections;
}

export function columnFor(dayType: DayType, hour: number): FreqColumn {
  if (dayType === "saturday") return "saturday";
  if (dayType === "sunday") return "sunday";
  const clockHour = hour % 24;
  if (clockHour >= 7 && clockHour <= 9) return "amPeak";
  if (clockHour >= 17 && clockHour <= 19) return "pmPeak";
  return "nonPeak";
}

function covers(cell: FreqCell, hour: number): boolean {
  if (!cell.window) return true;
  const start = (hour % 24) * 60;
  return start < cell.window.endMin && start + 60 > cell.window.startMin;
}

/** The hours 0-23 at which a section runs on a day type, by its own cells. */
export function sectionHours(section: FreqSection, dayType: DayType): number[] {
  const hours: number[] = [];
  for (let hour = EARLY_BEFORE_HOUR; hour < LATE_FROM_HOUR; hour += 1) {
    const cell = section.cells[columnFor(dayType, hour)];
    if (cell && covers(cell, hour)) hours.push(hour);
  }
  return hours;
}

/**
 * Minutes between trains on a line at a service-day hour (0-27), or `null`
 * when the table gives that line nothing. A line's headway is its first
 * section, in table order, with a cell for that hour: the table lists each
 * line's trunk first.
 */
export function headwayMinutesAt(sections: FreqSection[], line: string, dayType: DayType, hour: number): number | null {
  const own = sections.filter((section) => section.line === line);
  if (own.length === 0) return null;
  if (hour < EARLY_BEFORE_HOUR || hour >= LATE_FROM_HOUR) {
    return /^\d/.test(line) ? EARLY_LATE_MIN.lightRail : EARLY_LATE_MIN.heavyRail;
  }
  for (const section of own) {
    const cell = section.cells[columnFor(dayType, hour)];
    if (cell && covers(cell, hour)) return cell.minutes;
  }
  return null;
}

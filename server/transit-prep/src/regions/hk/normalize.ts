/**
 * Hong Kong MTR heavy rail + Light Rail → the shared shard model.
 *
 * No timetable exists for the MTR in any machine-readable form, so every
 * number here is assembled from what MTR does publish, and each one says where
 * it came from (docs/tracks/TRACK_T.md § T1a, "Model decisions"):
 *
 * - **Topology** — MTR open-data CSVs: line, direction variant, station order.
 * - **Coordinates** — OSM, by `ref` (`osm.ts`); the CSVs have none.
 * - **Heavy-rail run times** — the Trip Planner's cumulative minutes
 *   (`planner.ts`), weekday-morning basis, one-minute resolution.
 * - **Light Rail run times** — the LR Schedule page's first and last trains
 *   at every stop, differenced and averaged.
 * - **Headways** — the Average Train Frequency table (`frequency.ts`), emitted
 *   only for hours inside the service span.
 * - **Service span** — heavy rail: the planner's first and last train from each
 *   variant's origin; LR: the schedule's earliest first and latest last train.
 * - **Change cost** — the planner's walking minutes on routes that change line
 *   exactly once.
 */

import type { DayType, HeadwayRow, RouteEdge, RouteInfo, StopNode } from "../../model";
import { dayTypeOfDate } from "../../serviceCalendar";
import { encodePolyline, sliceEdge } from "../../shapeSlice";
import type { OsmRelation, OsmWay } from "../../structure";
import { cumulativeMeters, haversineMeters, type LatLon } from "../../util";
import { type FreqSection, headwayMinutesAt } from "./frequency";
import type { Variant } from "./lines";
import type { LrScheduleRoute } from "./lrSchedule";
import type { InterchangeWalk, RunTime, RunTimeProvenance } from "./planner";
import { LIGHT_RAIL_COLOR, MTR_LINE_COLORS, MTR_LINE_NAMES } from "./sources";

/** Where the planner prices no change at a multi-line station (NYC's typical in-station change). */
export const CHANGE_FALLBACK_SEC = 180;
/** No hop is published shorter than this: one-minute data reads two close stops as 0. */
export const MIN_HOP_SEC = 30;
/** A schedule difference past this is a loop closing or a turnaround, not a hop. */
const MAX_LR_HOP_MIN = 15;

export type HopProvenance = RunTimeProvenance | "lr-schedule" | "lr-distance";

export interface HkInputs {
  mtr: Variant[];
  lr: Variant[];
  /** Planner run times keyed `"<StationID>><StationID>"`. */
  runTimes: Map<string, RunTime>;
  /** First and last train (`HH:MM`) from each heavy-rail variant's origin, keyed `route\tvariant`. */
  spans: Map<string, { first: string; last: string }>;
  interchanges: InterchangeWalk[];
  /** The planner's numeric line ids → MTR line codes. */
  lineCodes: Map<number, string>;
  frequency: FreqSection[];
  lrSchedule: LrScheduleRoute[];
  coords: Map<string, LatLon>;
  /** OSM route relations and their ways, for colours and track geometry; empty without a cache. */
  relations: OsmRelation[];
  ways: OsmWay[];
  referenceDate: string;
}

export interface RepresentativeDay {
  date: string;
  nextDate: string;
  nextDayType: DayType;
  matchingDates: number;
  candidateDates: number;
}

export interface HkNormalized {
  stops: StopNode[];
  edges: RouteEdge[];
  routes: RouteInfo[];
  headways: HeadwayRow[];
  representativeDates: Record<DayType, RepresentativeDay>;
  stats: {
    stations: number;
    lightRailStops: number;
    edgeProvenance: Record<HopProvenance, number>;
    geomShipped: number;
    /** Multi-line stations given the fallback change cost, which the planner never priced. */
    changeFallback: string[];
    /** The planner's change walk per station and line pair, seconds, before the per-station median. */
    changePairs: Record<string, Record<string, number>>;
    headwayRows: number;
  };
}

const hhmm = (value: string): number => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) throw new Error(`not a clock time: ${value}`);
  return Number(match[1]) * 60 + Number(match[2]);
};

/**
 * The service-day hours (0-27) from a first train to a last train, both clock
 * minutes. A last train earlier on the clock than the first runs after
 * midnight, so it lands in hours 24+ (00:58 is hour 24).
 */
export function serviceHours(firstMin: number, lastMin: number): number[] {
  const last = lastMin < firstMin ? lastMin + 1440 : lastMin;
  const hours: number[] = [];
  for (let hour = Math.floor(firstMin / 60); hour <= Math.min(27, Math.floor(last / 60)); hour += 1) hours.push(hour);
  return hours;
}

const addDays = (date: string, delta: number): string => {
  const at = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8))));
  at.setUTCDate(at.getUTCDate() + delta);
  return at.toISOString().slice(0, 10).replace(/-/g, "");
};

/**
 * One date per day type, the next Wednesday, Saturday and Sunday on or after
 * the reference date. The tables describe MTR's frequency table, not a dated
 * timetable, so each "matches" exactly one candidate: itself.
 */
export function representativeDays(referenceDate: string): Record<DayType, RepresentativeDay> {
  const pick = (weekday: number): RepresentativeDay => {
    let date = referenceDate;
    for (let i = 0; i < 7; i += 1) {
      const candidate = addDays(referenceDate, i);
      const at = new Date(`${candidate.slice(0, 4)}-${candidate.slice(4, 6)}-${candidate.slice(6, 8)}T00:00:00Z`);
      if (at.getUTCDay() === weekday) {
        date = candidate;
        break;
      }
    }
    const nextDate = addDays(date, 1);
    return { date, nextDate, nextDayType: dayTypeOfDate(nextDate), matchingDates: 1, candidateDates: 1 };
  };
  return { weekday: pick(3), saturday: pick(6), sunday: pick(0) };
}

/**
 * Per-station change cost: the minimum walk per line pair, then the median
 * across pairs, so Admiralty's 3-minute East Rail change and its
 * cross-platform Island/Tsuen Wan one both count without either deciding it.
 *
 * A walk counts only when both lines serve the station. The planner also
 * reports a passage between two stations as an "interchange" at the far one —
 * Central's Island Line to Hong Kong's Tung Chung Line, 10 min — and that is
 * not a change inside Hong Kong station.
 */
export function changeCosts(
  stationIdToCode: Map<number, string>,
  linesAt: Map<string, Set<string>>,
  lineCodes: Map<number, string>,
  walks: InterchangeWalk[],
): { changeSec: Map<string, number>; pairs: Record<string, Record<string, number>>; fallback: string[] } {
  const multiLine = new Set([...linesAt].filter(([, lines]) => lines.size > 1).map(([code]) => code));
  const pairs: Record<string, Record<string, number>> = {};
  for (const walk of walks) {
    const code = stationIdToCode.get(walk.station);
    if (!code || !multiLine.has(code)) continue;
    const from = lineCodes.get(walk.fromLine);
    const to = lineCodes.get(walk.toLine);
    const lines = linesAt.get(code) as Set<string>;
    if (!from || !to || from === to || !lines.has(from) || !lines.has(to)) continue;
    const key = [from, to].sort().join("-");
    const byPair = pairs[code] ?? {};
    byPair[key] = Math.min(byPair[key] ?? Number.POSITIVE_INFINITY, walk.walkSec);
    pairs[code] = byPair;
  }
  const changeSec = new Map<string, number>();
  const fallback: string[] = [];
  for (const code of [...multiLine].sort()) {
    const values = Object.values(pairs[code] ?? {}).sort((a, b) => a - b);
    if (values.length === 0) {
      changeSec.set(code, CHANGE_FALLBACK_SEC);
      fallback.push(code);
      continue;
    }
    const mid = Math.floor(values.length / 2);
    changeSec.set(
      code,
      Math.round(values.length % 2 ? (values[mid] as number) : ((values[mid - 1] as number) + (values[mid] as number)) / 2),
    );
  }
  return { changeSec, pairs, fallback };
}

/** A schedule stop name without its platform: `Tin King (Platform 2)` is Tin King. */
const stopKey = (name: string): string =>
  name
    .replace(/\(Platform \d+\)/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/**
 * Light Rail hop seconds for one route direction from the schedule, or `null`
 * per hop where the schedule cannot say — the far end of a one-way loop, or a
 * terminus listed only as a departure.
 */
export function lrHopTimes(
  variant: Variant,
  schedule: LrScheduleRoute | undefined,
): ({ sec: number; observations: number } | null)[] {
  const hops = variant.stations.slice(1).map(() => null as { sec: number; observations: number } | null);
  if (!schedule) return hops;
  const lastName = stopKey((variant.stations.at(-1) as Variant["stations"][number]).name);
  const column =
    schedule.destinations.length === 0 ? 0 : schedule.destinations.findIndex((dest) => stopKey(dest) === lastName);
  if (column < 0) return hops;
  const timeAt = (name: string, which: "first" | "last"): number | null => {
    const rows = schedule.rows.filter((row) => stopKey(row.stop) === stopKey(name));
    const values = rows.map((row) => row[which][column]).filter((value): value is number => value !== null && value !== undefined);
    return values.length > 0 ? Math.min(...values) : null;
  };
  for (let i = 0; i + 1 < variant.stations.length; i += 1) {
    const a = (variant.stations[i] as Variant["stations"][number]).name;
    const b = (variant.stations[i + 1] as Variant["stations"][number]).name;
    const diffs: number[] = [];
    for (const which of ["first", "last"] as const) {
      const ta = timeAt(a, which);
      const tb = timeAt(b, which);
      if (ta === null || tb === null) continue;
      const diff = (tb - ta + 1440) % 1440;
      if (diff <= MAX_LR_HOP_MIN) diffs.push(diff);
    }
    if (diffs.length > 0) {
      hops[i] = {
        sec: Math.max(MIN_HOP_SEC, Math.round((diffs.reduce((sum, d) => sum + d, 0) / diffs.length) * 60)),
        observations: diffs.length,
      };
    }
  }
  return hops;
}

/** Light Rail service span for one direction: the earliest first train and latest last train. */
function lrSpan(variant: Variant, schedule: LrScheduleRoute | undefined): number[] {
  if (!schedule) return [];
  const lastName = stopKey((variant.stations.at(-1) as Variant["stations"][number]).name);
  const column =
    schedule.destinations.length === 0 ? 0 : schedule.destinations.findIndex((dest) => stopKey(dest) === lastName);
  if (column < 0) return [];
  const names = new Set(variant.stations.map((station) => stopKey(station.name)));
  const rows = schedule.rows.filter((row) => names.has(stopKey(row.stop)));
  const firsts = rows.map((row) => row.first[column]).filter((v): v is number => typeof v === "number");
  // A last train after midnight belongs to the service day before it.
  const lasts = rows.map((row) => row.last[column]).filter((v): v is number => typeof v === "number").map((v) => (v < 240 ? v + 1440 : v));
  if (firsts.length === 0 || lasts.length === 0) return [];
  return serviceHours(Math.min(...firsts), Math.max(...lasts) % 1440);
}

/**
 * Each route relation's track as polylines: member ways in relation order,
 * each flipped to meet the last, a new piece wherever two ways do not meet.
 * Platforms and stops are not track and are skipped.
 */
export function trackLines(relations: OsmRelation[], ways: OsmWay[]): Map<string, LatLon[][]> {
  const wayById = new Map(ways.map((way) => [way.id, way]));
  const lines = new Map<string, LatLon[][]>();
  const near = (a: LatLon, b: LatLon): boolean => haversineMeters(a.lat, a.lon, b.lat, b.lon) < 30;
  for (const relation of [...relations].sort((a, b) => a.id - b.id)) {
    const ref = relation.tags?.ref;
    if (!ref) continue;
    const pieces: LatLon[][] = [];
    let current: LatLon[] = [];
    for (const member of relation.members ?? []) {
      if (member.type !== "way" || member.role.startsWith("platform") || member.role.startsWith("stop")) continue;
      const geometry = wayById.get(member.ref)?.geometry;
      if (!geometry || geometry.length < 2) continue;
      const head = geometry[0] as LatLon;
      const tail = geometry.at(-1) as LatLon;
      if (current.length === 0) {
        current = [...geometry];
        continue;
      }
      const end = current.at(-1) as LatLon;
      if (near(end, head)) current.push(...geometry.slice(1));
      else if (near(end, tail)) current.push(...[...geometry].reverse().slice(1));
      else if (pieces.length === 0 && near(current[0] as LatLon, head) && current.length > 1) {
        current = [...current.reverse(), ...geometry.slice(1)];
      } else if (pieces.length === 0 && near(current[0] as LatLon, tail) && current.length > 1) {
        current = [...current.reverse(), ...[...geometry].reverse().slice(1)];
      } else {
        pieces.push(current);
        current = [...geometry];
      }
    }
    if (current.length > 1) pieces.push(current);
    lines.set(ref, [...(lines.get(ref) ?? []), ...pieces]);
  }
  return lines;
}

/** The furthest a stop may sit from its own line's track and still slice it. */
const MAX_SNAP_M = 150;

function sliceFromTrack(
  pieces: { shape: LatLon[]; cum: number[] }[],
  from: LatLon,
  to: LatLon,
): { distM: number; geom?: string } | null {
  const chord = haversineMeters(from.lat, from.lon, to.lat, to.lon);
  for (const { shape, cum } of pieces) {
    const slice = sliceEdge(shape, cum, from, to);
    if (!slice || slice.snapM > MAX_SNAP_M) continue;
    // Track is never shorter than the chord, and an adjacent-stop slice three
    // times the chord has taken a loop the trains do not.
    if (slice.alongTrackM < chord * 0.9 || slice.alongTrackM > chord * 3 + 200) continue;
    return { distM: Math.round(slice.alongTrackM), ...(slice.interior.length > 0 ? { geom: encodePolyline(slice.interior) } : {}) };
  }
  return null;
}

const relationColour = (relations: OsmRelation[], ref: string): string | undefined => {
  const colour = [...relations]
    .sort((a, b) => a.id - b.id)
    .map((relation) => (relation.tags?.ref === ref ? relation.tags?.colour : undefined))
    .find((value) => value && /^#?[0-9a-fA-F]{6}$/.test(value));
  return colour?.replace("#", "").toUpperCase();
};

export function normalizeHk(input: HkInputs): HkNormalized {
  const coordOf = (id: string): LatLon => {
    const point = input.coords.get(id);
    if (!point) throw new Error(`no OSM coordinates for ${id}`);
    return point;
  };
  const missing = [
    ...input.mtr.flatMap((variant) => variant.stations.map((station) => `mtr:${station.code}`)),
    ...input.lr.flatMap((variant) => variant.stations.map((station) => `lr:${station.id}`)),
  ].filter((id) => !input.coords.has(id));
  if (missing.length > 0) throw new Error(`no OSM coordinates for ${[...new Set(missing)].sort().join(", ")}`);

  const linesAt = new Map<string, Set<string>>();
  const stationIdToCode = new Map<number, string>();
  const stops = new Map<string, StopNode>();
  for (const variant of input.mtr) {
    for (const station of variant.stations) {
      const lines = linesAt.get(station.code) ?? new Set<string>();
      lines.add(variant.route);
      linesAt.set(station.code, lines);
      stationIdToCode.set(station.id, station.code);
      const id = `mtr:${station.code}`;
      if (!stops.has(id)) stops.set(id, { id, name: station.name, ...coordOf(id) });
    }
  }
  for (const variant of input.lr) {
    for (const station of variant.stations) {
      const id = `lr:${station.id}`;
      if (!stops.has(id)) stops.set(id, { id, name: station.name, ...coordOf(id) });
    }
  }
  const { changeSec, pairs, fallback } = changeCosts(stationIdToCode, linesAt, input.lineCodes, input.interchanges);
  for (const [code, sec] of changeSec) (stops.get(`mtr:${code}`) as StopNode).changeSec = sec;

  const tracks = new Map(
    [...trackLines(input.relations, input.ways)].map(([ref, pieces]) => [
      ref,
      pieces.map((shape) => ({ shape, cum: cumulativeMeters(shape) })),
    ]),
  );
  const provenance: Record<HopProvenance, number> = {
    "planner-mid": 0,
    "planner-reverse": 0,
    "planner-after-change": 0,
    fallback: 0,
    "lr-schedule": 0,
    "lr-distance": 0,
  };
  let geomShipped = 0;
  const edges: RouteEdge[] = [];
  const seen = new Set<string>();
  const pending: RouteEdge[] = [];
  const addEdge = (from: string, to: string, route: string, direction: number, medianSec: number, trips: number, how: HopProvenance): RouteEdge | null => {
    const key = `${from}\t${to}\t${route}\t${direction}`;
    if (from === to || seen.has(key)) return null;
    seen.add(key);
    const a = coordOf(from);
    const b = coordOf(to);
    const sliced = sliceFromTrack(tracks.get(route) ?? [], a, b);
    const edge: RouteEdge = {
      from,
      to,
      route,
      direction,
      medianSec,
      trips,
      distM: sliced?.distM ?? Math.round(haversineMeters(a.lat, a.lon, b.lat, b.lon)),
      ...(sliced?.geom ? { geom: sliced.geom } : {}),
    };
    if (edge.geom) geomShipped += 1;
    provenance[how] += 1;
    edges.push(edge);
    return edge;
  };

  for (const variant of input.mtr) {
    for (let i = 0; i + 1 < variant.stations.length; i += 1) {
      const a = variant.stations[i] as Variant["stations"][number];
      const b = variant.stations[i + 1] as Variant["stations"][number];
      const time = input.runTimes.get(`${a.id}>${b.id}`);
      if (!time) throw new Error(`no planner run time for ${variant.route} ${a.code}→${b.code}`);
      addEdge(`mtr:${a.code}`, `mtr:${b.code}`, variant.route, variant.direction, time.sec, time.observations, time.provenance);
    }
  }
  for (const variant of input.lr) {
    const hops = lrHopTimes(
      variant,
      input.lrSchedule.find((route) => route.route === variant.route),
    );
    for (let i = 0; i + 1 < variant.stations.length; i += 1) {
      const a = variant.stations[i] as Variant["stations"][number];
      const b = variant.stations[i + 1] as Variant["stations"][number];
      const hop = hops[i] ?? null;
      const edge = addEdge(
        `lr:${a.id}`,
        `lr:${b.id}`,
        variant.route,
        variant.direction,
        hop?.sec ?? 0,
        hop?.observations ?? 0,
        hop ? "lr-schedule" : "lr-distance",
      );
      if (edge && !hop) pending.push(edge);
    }
  }
  // A Light Rail hop the schedule cannot time runs at the network's own
  // scheduled mean speed over its distance.
  const timed = edges.filter((edge) => /^lr:/.test(edge.from) && edge.medianSec > 0);
  const mps = timed.reduce((s, e) => s + e.distM, 0) / Math.max(1, timed.reduce((s, e) => s + e.medianSec, 0));
  for (const edge of pending) edge.medianSec = Math.max(MIN_HOP_SEC, Math.round(edge.distM / (mps > 0 ? mps : 5)));

  const routes: RouteInfo[] = [
    ...[...new Set(input.mtr.map((variant) => variant.route))].map((id) => ({
      id,
      shortName: id,
      longName: MTR_LINE_NAMES[id] ?? id,
      type: 1,
      color: relationColour(input.relations, id) ?? MTR_LINE_COLORS[id] ?? "808080",
      textColor: "FFFFFF",
    })),
    ...[...new Set(input.lr.map((variant) => variant.route))].map((id) => ({
      id,
      shortName: id,
      longName: `Light Rail ${id}`,
      type: 0,
      color: relationColour(input.relations, id) ?? LIGHT_RAIL_COLOR,
      textColor: "000000",
    })),
  ].sort((a, b) => (a.id < b.id ? -1 : 1));

  // Service span per route direction: the union of its variants' spans.
  const spanHours = new Map<string, Set<number>>();
  const spanOf = (route: string, direction: number): Set<number> => {
    const key = `${route}\t${direction}`;
    const hours = spanHours.get(key) ?? new Set<number>();
    spanHours.set(key, hours);
    return hours;
  };
  for (const variant of input.mtr) {
    const span = input.spans.get(`${variant.route}\t${variant.variant}`);
    const hours = spanOf(variant.route, variant.direction);
    if (span) for (const hour of serviceHours(hhmm(span.first), hhmm(span.last))) hours.add(hour);
  }
  for (const variant of input.lr) {
    const hours = spanOf(variant.route, variant.direction);
    for (const hour of lrSpan(
      variant,
      input.lrSchedule.find((route) => route.route === variant.route),
    ))
      hours.add(hour);
  }
  const headways: HeadwayRow[] = [];
  for (const [key, hours] of [...spanHours].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const [route, direction] = key.split("\t") as [string, string];
    for (const dayType of ["weekday", "saturday", "sunday"] as const) {
      for (const hour of [...hours].sort((a, b) => a - b)) {
        const minutes = headwayMinutesAt(input.frequency, route, dayType, hour);
        if (minutes === null) continue;
        const medianSec = Math.round(minutes * 60);
        headways.push({
          route,
          direction: Number(direction),
          dayType,
          hour,
          medianSec,
          trips: Math.max(1, Math.round(3600 / medianSec)),
          services: 1,
        });
      }
    }
  }

  return {
    stops: [...stops.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
    edges,
    routes,
    headways,
    representativeDates: representativeDays(input.referenceDate),
    stats: {
      stations: [...stops.keys()].filter((id) => id.startsWith("mtr:")).length,
      lightRailStops: [...stops.keys()].filter((id) => id.startsWith("lr:")).length,
      edgeProvenance: provenance,
      geomShipped,
      changeFallback: fallback,
      changePairs: pairs,
      headwayRows: headways.length,
    },
  };
}

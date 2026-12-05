import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { lrVariants, mtrVariants, parseLrRoutes, parseMtrLines } from "../src/regions/hk/lines";
import {
  crawlVariant,
  interchangeWalks,
  type PlannerResponse,
  resolveRunTimes,
  routeHops,
  singleLineHops,
} from "../src/regions/hk/planner";

// Real MTR open-data CSVs and real Trip Planner responses, recorded 2026-12-05
// HKT (docs/tracks/TRACK_T.md § Ground truth). The planner fixtures drop only
// the prose `tnc` and `firstLastTrainRemark` fields.
const fixture = (name: string): string => readFileSync(join(import.meta.dirname, "fixtures", "hk", name), "utf8");
const planner = (name: string): PlannerResponse => JSON.parse(fixture(name)) as PlannerResponse;

const CEN_CHW = [1, 2, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37];

test("the station CSV skips its blank trailing rows and lists 100 stations", () => {
  const rows = parseMtrLines(fixture("mtr_lines_and_stations.csv"));
  assert.ok(rows.every((row) => row.code !== "" && Number.isInteger(row.id)));
  assert.equal(new Set(rows.map((row) => row.id)).size, 100);
});

test("Island Line UT runs 17 stations from Kennedy Town, as direction 0", () => {
  const variants = mtrVariants(parseMtrLines(fixture("mtr_lines_and_stations.csv")));
  const ut = variants.find((variant) => variant.route === "ISL" && variant.variant === "UT");
  assert.ok(ut);
  assert.equal(ut.stations.length, 17);
  assert.equal(ut.stations[0]?.code, "KET");
  assert.equal(ut.stations.at(-1)?.code, "CHW");
  assert.equal(ut.direction, 0);
  const dt = variants.find((variant) => variant.route === "ISL" && variant.variant === "DT");
  assert.equal(dt?.direction, 1);
  // Branch variants keep their own stations and share the line's route id.
  const lmc = variants.find((variant) => variant.variant === "LMC-UT");
  assert.equal(lmc?.route, "EAL");
  assert.equal(lmc?.direction, 0);
  assert.equal(lmc?.stations.at(-1)?.code, "LMC");
  assert.equal(variants.length, 24);
});

test("the Light Rail CSV gives 11 routes over 68 stops", () => {
  const rows = parseLrRoutes(fixture("light_rail_routes_and_stops.csv"));
  assert.equal(new Set(rows.map((row) => row.route)).size, 11);
  assert.equal(new Set(rows.map((row) => row.id)).size, 68);
  const variants = lrVariants(rows);
  const r505 = variants.find((variant) => variant.route === "505" && variant.direction === 0);
  assert.equal(r505?.stations[0]?.name, "Sam Shing");
});

test("the CEN→CHW planner path gives 12 single-line Island Line hops", () => {
  const hops = singleLineHops(planner("planner-CEN-CHW.json"), CEN_CHW);
  assert.ok(hops);
  assert.equal(hops.length, 12);
  // Cumulative minutes: the whole trip is 25 min, its first hop padded.
  assert.equal(
    hops.reduce((sum, hop) => sum + hop.sec, 0),
    25 * 60,
  );
  assert.deepEqual(
    hops.map((hop) => hop.first),
    [true, ...new Array(11).fill(false)],
  );
  const wacCab = hops.find((hop) => hop.from === 27 && hop.to === 28);
  assert.equal(wacCab?.sec, 120);
});

test("a path that leaves the expected stations is not a single-line answer", () => {
  // CEN→TIK never rides CEN→CHW's stations in order.
  assert.equal(singleLineHops(planner("planner-CEN-TIK.json"), CEN_CHW), null);
});

test("CEN→TIK prices the change at North Point at 2 min and Mong Kok at 1", () => {
  const walks = interchangeWalks(planner("planner-CEN-TIK.json"));
  assert.deepEqual(
    walks.find((walk) => walk.station === 31),
    { station: 31, fromLine: 13, toLine: 15, walkSec: 120 },
  );
  assert.equal(walks.find((walk) => walk.station === 6)?.walkSec, 60);
  // Route 3 changes twice for 7 min of walking, which no one station owns.
  assert.equal(walks.some((walk) => walk.station === 2 || walk.station === 8), false);
});

/** A planner that answers with one line straight down `stations`, 2 min a hop. */
function straightPlanner(stations: number[], refuse: (o: number, d: number) => boolean) {
  const queries: string[] = [];
  const fetch = async (o: number, d: number): Promise<PlannerResponse> => {
    queries.push(`${o}-${d}`);
    const from = stations.indexOf(o);
    const to = stations.indexOf(d);
    const ids = refuse(o, d) ? [o, 999, d] : stations.slice(from, to + 1);
    return {
      errorCode: "0",
      routes: [
        {
          time: (ids.length - 1) * 2,
          walkingTime: 0,
          interchangeStationsNo: 0,
          path: ids.map((id, index) => ({
            ID: id,
            lineID: 13,
            linkType: index === ids.length - 1 ? "END" : "RIDE",
            time: String(index * 2),
          })),
        },
      ],
    };
  };
  return { fetch, queries };
}

test("a variant whose end-to-end answer changes line is bisected with one hop of overlap", async () => {
  const stations = [1, 2, 3, 4, 5, 6];
  const { fetch, queries } = straightPlanner(stations, (o, d) => o === 1 && d === 6);
  const crawl = await crawlVariant(stations, fetch);
  assert.deepEqual(queries, ["1-6", "1-4", "3-6"]);
  assert.deepEqual(crawl.failed, []);
  // 3→4 is the right half's padded first hop, but the left half rode it mid-path.
  const mid = crawl.hops.filter((hop) => hop.from === 3 && hop.to === 4);
  assert.deepEqual(
    mid.map((hop) => hop.first),
    [false, true],
  );
});

test("a terminus first hop comes from the opposite variant, where it is the last hop", () => {
  const up = [
    { from: 1, to: 2, sec: 180, first: true },
    { from: 2, to: 3, sec: 120, first: false },
  ];
  const down = [
    { from: 3, to: 2, sec: 180, first: true },
    { from: 2, to: 1, sec: 120, first: false },
  ];
  const times = resolveRunTimes([...up, ...down]);
  assert.deepEqual(times.get("1>2"), { sec: 120, observations: 1, provenance: "planner-reverse" });
  assert.deepEqual(times.get("2>3"), { sec: 120, observations: 1, provenance: "planner-mid" });
  // Straight after a change ranks below a mid-journey reading, either way round.
  const changed = resolveRunTimes([
    { from: 5, to: 6, sec: 240, first: true },
    { from: 5, to: 6, sec: 180, first: false, afterChange: true },
  ]);
  assert.deepEqual(changed.get("5>6"), { sec: 180, observations: 1, provenance: "planner-after-change" });
  assert.deepEqual(changed.get("6>5")?.provenance, undefined);
  assert.equal(
    resolveRunTimes([
      { from: 5, to: 6, sec: 180, first: false, afterChange: true },
      { from: 6, to: 5, sec: 120, first: false },
    ]).get("5>6")?.provenance,
    "planner-reverse",
  );
  // A hop seen only as a padded first hop, both ways, is a fallback.
  const lone = resolveRunTimes([{ from: 7, to: 8, sec: 180, first: true }]);
  assert.deepEqual(lone.get("7>8"), { sec: 180, observations: 1, provenance: "fallback" });
});

test("the hop out of a single change is a ride once the planner's walk is taken off", () => {
  const [viaNorthPoint, viaMongKok, viaTwoChanges] = planner("planner-CEN-TIK.json").routes ?? [];
  assert.ok(viaNorthPoint && viaMongKok && viaTwoChanges);
  const hops = routeHops(viaNorthPoint);
  // Into North Point on the Island Line: an ordinary ride, 11→13.
  assert.deepEqual(
    hops.find((hop) => hop.to === 31),
    { from: 30, to: 31, sec: 120, first: false },
  );
  // Out of it on Tseung Kwan O: 13→17 holds the 2-min walk.
  assert.deepEqual(
    hops.find((hop) => hop.from === 31),
    { from: 31, to: 32, sec: 120, first: false, afterChange: true },
  );
  // Two changes share one walking total, so neither hop out is kept.
  const twice = routeHops(viaTwoChanges);
  assert.equal(twice.some((hop) => hop.from === 2 || hop.from === 8), false);
  assert.ok(twice.some((hop) => hop.from === 94 && hop.to === 64));
});

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseTransitManifest, parseTransitShard } from "../../../app/lib/transit/shardContract";
import { writeOsmCache } from "../src/osm";
import { buildHkGeneration } from "../src/regions/hk/build";
import { mtrVariants, parseMtrLines } from "../src/regions/hk/lines";
import { changeCosts, serviceHours } from "../src/regions/hk/normalize";
import { interchangeWalks, type PlannerResponse } from "../src/regions/hk/planner";
import type { OsmRelation, OsmWay } from "../src/structure";
import { verifyGeneration } from "../src/verify";

// A hermetic Hong Kong build: the real MTR CSVs cut to the Island Line and
// Light Rail 505, the real planner answers for both Island Line directions,
// the real frequency and LR schedule tables, and a synthetic OSM cache that
// carries a Shenzhen Metro decoy north of the river.
const fixtureDir = join(import.meta.dirname, "fixtures", "hk");
const fixture = (name: string): string => readFileSync(join(fixtureDir, name), "utf8");

function only(csv: string, keep: (line: string) => boolean): string {
  const lines = csv.split(/\r?\n/);
  return [lines[0], ...lines.slice(1).filter((line) => line.trim() !== "" && keep(line))].join("\r\n");
}

const ISL = mtrVariants(parseMtrLines(fixture("mtr_lines_and_stations.csv"))).find(
  (variant) => variant.route === "ISL" && variant.variant === "UT",
)?.stations as { code: string; id: number; name: string }[];
const LR_505 = only(fixture("light_rail_routes_and_stops.csv"), (line) => line.startsWith("505,"))
  .split("\r\n")
  .slice(1)
  .map((line) => Number(line.split(",")[3]));

/** Island Line stations ~1 km apart west to east; Light Rail 505 stops in a column. */
const islPoint = (index: number) => ({ lat: 22.28, lon: 114.1 + 0.01 * index });
const lrPoint = (index: number) => ({ lat: 22.39 + 0.002 * index, lon: 113.97 });

async function seedRoot(root: string): Promise<void> {
  const raw = join(root, "raw", "hk");
  await mkdir(join(raw, "planner"), { recursive: true });
  await writeFile(join(raw, "mtr_lines_and_stations.csv"), only(fixture("mtr_lines_and_stations.csv"), (line) => line.startsWith('"ISL"')));
  await writeFile(join(raw, "light_rail_routes_and_stops.csv"), only(fixture("light_rail_routes_and_stops.csv"), (line) => line.startsWith("505,")));
  await writeFile(join(raw, "train_service_index.html"), fixture("train_service_index.table.html.txt"));
  await writeFile(join(raw, "schedule_index.html"), fixture("schedule_index.505.html.txt"));
  const planner: [number, number, string][] = [
    [83, 37, "planner-KET-CHW.json"],
    [1, 37, "planner-CEN-CHW.json"],
    [37, 83, "planner-CHW-KET.json"],
    [1, 49, "planner-CEN-TIK.json"],
  ];
  for (const [o, d, name] of planner) await writeFile(join(raw, "planner", `${o}-${d}.json`), fixture(name));
  const sha = "c".repeat(64);
  await writeFile(
    join(raw, "receipts.json"),
    JSON.stringify({
      version: 1,
      sources: ["mtr-lines-and-stations", "light-rail-routes-and-stops", "mtr-train-frequency", "light-rail-schedule"].map((id) => ({
        id,
        url: `https://example.invalid/${id}`,
        file: id,
        licence: "test",
        bytes: 1,
        sha256: sha,
        lastModified: "unrecorded",
        fetchedAt: "2026-12-05T00:00:00.000Z",
      })),
      planner: planner.map(([origin, destination]) => ({
        origin,
        destination,
        url: "https://example.invalid/planner",
        bytes: 1,
        sha256: sha,
        fetchedAt: "2026-12-05T00:00:00.000Z",
      })),
    }),
  );

  // OSM. Ids are chosen so the Shenzhen decoys sort first: a filter that only
  // broke ties by id would take them.
  const track: OsmWay = {
    id: 100,
    tags: { railway: "subway", tunnel: "yes" },
    geometry: ISL.flatMap((_, index) => {
      const p = islPoint(index);
      return index === 0 ? [p] : [{ lat: p.lat + 0.0005, lon: p.lon - 0.005 }, p];
    }),
  };
  const cen = islPoint(ISL.findIndex((station) => station.code === "CEN"));
  const platform: OsmWay = {
    id: 101,
    tags: { railway: "platform" },
    geometry: [
      { lat: cen.lat + 0.0002, lon: cen.lon - 0.0005 },
      { lat: cen.lat + 0.0002, lon: cen.lon + 0.0005 },
    ],
  };
  const shenzhenTrack: OsmWay = { id: 1, tags: { railway: "subway", tunnel: "yes" }, geometry: [{ lat: 22.56, lon: 114.05 }, { lat: 22.57, lon: 114.06 }] };
  const shenzhenPlatform: OsmWay = { id: 2, tags: { railway: "platform" }, geometry: [{ lat: 22.56, lon: 114.05 }, { lat: 22.5601, lon: 114.0505 }] };
  const relations: OsmRelation[] = [
    {
      id: 10,
      tags: { type: "route", route: "subway", ref: "4", colour: "#00FF00", operator: "港鐵（深圳）MTR Corporation (Shenzhen) Limited" },
      members: [
        { type: "way", ref: 1, role: "" },
        { type: "way", ref: 2, role: "platform" },
      ],
    },
    {
      id: 20,
      tags: { type: "route", route: "subway", ref: "ISL", colour: "#007dc5", operator: "香港鐵路有限公司 MTR Corporation" },
      members: [
        { type: "way", ref: 100, role: "" },
        { type: "way", ref: 101, role: "platform" },
      ],
    },
  ];
  const stopAreas: OsmRelation[] = [
    { id: 30, tags: { public_transport: "stop_area" }, members: [{ type: "way", ref: 2, role: "platform" }, { type: "node", ref: 5, role: "" }] },
    { id: 40, tags: { public_transport: "stop_area", ref: "CEN" }, members: [{ type: "way", ref: 101, role: "platform" }, { type: "node", ref: 500, role: "" }] },
    // No platform anywhere: Admiralty's doors come by the stop area's ref,
    // Wan Chai's by its name — and the second Wan Chai door is a namesake 5 km off.
    { id: 50, tags: { public_transport: "stop_area", ref: "ADM" }, members: [{ type: "node", ref: 600, role: "" }] },
    { id: 60, tags: { public_transport: "stop_area", "name:en": "Wan Chai Station" }, members: [{ type: "node", ref: 700, role: "" }, { type: "node", ref: 701, role: "" }] },
  ];
  const adm = islPoint(ISL.findIndex((station) => station.code === "ADM"));
  const wac = islPoint(ISL.findIndex((station) => station.code === "WAC"));
  await writeOsmCache({
    relations,
    ways: [shenzhenTrack, shenzhenPlatform, track, platform],
    stopAreas,
    entrances: [
      { id: 5, lat: 22.5601, lon: 114.0501, tags: { railway: "subway_entrance" } },
      { id: 500, lat: cen.lat + 0.0006, lon: cen.lon, tags: { railway: "subway_entrance", ref: "A" } },
      { id: 600, lat: adm.lat + 0.0006, lon: adm.lon, tags: { railway: "subway_entrance", ref: "B" } },
      { id: 700, lat: wac.lat - 0.0006, lon: wac.lon, tags: { railway: "subway_entrance", entrance: "exit" } },
      { id: 701, lat: wac.lat + 0.05, lon: wac.lon, tags: { railway: "subway_entrance" } },
    ],
    receipt: {
      fetchedAt: "2026-12-05T00:00:00.000Z",
      endpoint: "fixture",
      bbox: { south: 22.13, west: 113.82, north: 22.57, east: 114.45 },
      relations: { count: 2, bytes: 0, sha256: sha },
      ways: { count: 4, bytes: 0, sha256: sha },
    },
  });
  const stations = [
    // A Shenzhen station reusing an MTR code, north of the river.
    { type: "node", id: 3, lat: 22.56, lon: 114.05, tags: { railway: "station", ref: "CEN", network: "Shenzhen Metro" } },
    ...ISL.map((station, index) => ({
      type: "node",
      id: 1000 + index,
      ...islPoint(index),
      tags: { railway: "station", station: "subway", ref: station.code, network: "MTR" },
    })),
    ...LR_505.map((id, index) => ({
      type: "node",
      id: 2000 + index,
      ...lrPoint(index),
      tags: { railway: "station", station: "light_rail", ref: String(id).padStart(3, "0"), network: "港鐵 MTR" },
    })),
  ];
  await writeFile(join(root, "raw", "osm", "stations.json"), JSON.stringify(stations));
}

async function withRoot<T>(root: string, run: () => Promise<T>): Promise<T> {
  const previous = process.env.TRANSIT_PREP_ROOT;
  process.env.TRANSIT_PREP_ROOT = root;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.TRANSIT_PREP_ROOT;
    else process.env.TRANSIT_PREP_ROOT = previous;
  }
}

const built = (async () => {
  const root = await mkdtemp(join(tmpdir(), "tp-hk-"));
  return withRoot(root, async () => {
    await seedRoot(root);
    const result = await buildHkGeneration({ referenceDate: "20261205" });
    const verified = await verifyGeneration(result.generation);
    const manifest = JSON.parse(await readFile(join(result.directory, "manifest.json"), "utf8"));
    const shard = JSON.parse(await readFile(join(result.directory, "subway.json"), "utf8"));
    return { result, verified, manifest, shard };
  });
})();

test("the Hong Kong build passes verify and the client parsers", async () => {
  const { result, verified, manifest, shard } = await built;
  assert.match(result.generation, /^hk-\d{4}-\d{2}-\d{2}-[a-f0-9]{12}$/);
  assert.equal(verified.shards, 1);
  const parsedManifest = parseTransitManifest(manifest, result.generation);
  const ref = parsedManifest.shards[0];
  assert.ok(ref);
  const parsed = parseTransitShard(shard, ref);
  assert.equal(parsed.kind, "subway");
  assert.ok(parsed.routes.some((route) => route.id === "ISL" && route.type === 1));
  assert.ok(parsed.routes.some((route) => route.id === "505" && route.type === 0));
  assert.ok(result.shardBytes < 3_000_000);
});

test("every Island Line edge has a planner run time, none a fallback, and WAC→CAB pools every reading", async () => {
  const { shard, result } = await built;
  const isl = shard.edges.filter((edge: { route: string }) => edge.route === "ISL");
  assert.equal(isl.length, 32);
  assert.equal(result.stats.edgeProvenance.fallback, 0);
  assert.equal(result.stats.edgeProvenance["planner-reverse"], 2);
  const wacCab = isl.find((edge: { from: string; to: string }) => edge.from === "mtr:WAC" && edge.to === "mtr:CAB");
  // 3 min from Kennedy Town (KET→CHW, 11→14) and 2 from Central (CEN→CHW,
  // 5→7): the planner rounds cumulative minutes per query, so every reading
  // counts.
  // CEN→TIK's Island Line leg reads 2 again, so the median is 2 min.
  assert.equal(wacCab?.medianSec, 120);
  assert.equal(wacCab?.trips, 3);
  assert.equal(wacCab?.direction, 0);
});

test("the Island Line end to end lies between 26 and 31 min (observatory 28.4)", async () => {
  const { shard } = await built;
  const up = shard.edges.filter((edge: { route: string; direction: number }) => edge.route === "ISL" && edge.direction === 0);
  const minutes = up.reduce((sum: number, edge: { medianSec: number }) => sum + edge.medianSec, 0) / 60;
  assert.ok(minutes >= 26 && minutes <= 31, `${minutes} min`);
});

test("Island Line headways exist for all three day types, only inside the service span", async () => {
  const { shard } = await built;
  const rows = shard.headways.filter((row: { route: string; direction: number }) => row.route === "ISL" && row.direction === 0);
  for (const dayType of ["weekday", "saturday", "sunday"]) {
    const hours = rows.filter((row: { dayType: string }) => row.dayType === dayType).map((row: { hour: number }) => row.hour);
    // KET→CHW: first train 06:00, last 00:50 (service hour 24).
    assert.equal(Math.min(...hours), 6, dayType);
    assert.equal(Math.max(...hours), 24, dayType);
  }
  const weekday8 = rows.find((row: { dayType: string; hour: number }) => row.dayType === "weekday" && row.hour === 8);
  assert.equal(weekday8?.medianSec, 114);
});

test("Shenzhen's metro gives Hong Kong no route, station, door or structure; HK stop areas give doors", async () => {
  const { shard } = await built;
  assert.equal(
    shard.routes.some((route: { id: string }) => route.id === "4"),
    false,
  );
  const cen = shard.stops.find((stop: { id: string }) => stop.id === "mtr:CEN");
  assert.ok(cen.lat < 22.54, "Central is not the Shenzhen namesake");
  for (const stop of shard.stops) {
    for (const door of stop.entrances ?? []) assert.ok(door.lat <= 22.54, `${stop.id} door in Shenzhen`);
  }
  assert.equal(cen.entrances.length, 1);
  const adm = shard.stops.find((stop: { id: string }) => stop.id === "mtr:ADM");
  assert.equal(adm.entrances.length, 1);
  const wac = shard.stops.find((stop: { id: string }) => stop.id === "mtr:WAC");
  assert.deepEqual(wac.entrances, [{ lat: 22.28 - 0.0006, lon: wac.lon, exitOnly: true }]);
  // The Island Line colour comes from its own relation, not the decoy's.
  assert.equal(shard.routes.find((route: { id: string }) => route.id === "ISL").color, "007DC5");
  const structured = shard.edges.filter((edge: { structure?: unknown }) => edge.structure);
  assert.ok(structured.length > 0);
  assert.ok(structured.every((edge: { route: string }) => edge.route === "ISL"));
});

test("Light Rail stops are street-level: an explicit empty door list and schedule run times", async () => {
  const { shard, result } = await built;
  const lr = shard.stops.filter((stop: { id: string }) => stop.id.startsWith("lr:"));
  assert.ok(lr.length > 0);
  assert.ok(lr.every((stop: { entrances: unknown[] }) => Array.isArray(stop.entrances) && stop.entrances.length === 0));
  assert.ok(result.stats.edgeProvenance["lr-schedule"] > 0);
  const lrEdges = shard.edges.filter((edge: { route: string }) => edge.route === "505");
  assert.ok(lrEdges.every((edge: { medianSec: number }) => edge.medianSec >= 30));
});

test("the CEN→TIK planner answer prices North Point at 120 s", () => {
  const walks = interchangeWalks(JSON.parse(fixture("planner-CEN-TIK.json")) as PlannerResponse);
  const lineCodes = new Map([
    [11, "TWL"],
    [12, "KTL"],
    [13, "ISL"],
    [15, "TKL"],
    [17, "EAL"],
  ]);
  const linesAt = new Map([
    ["NOP", new Set(["ISL", "TKL"])],
    ["MOK", new Set(["TWL", "KTL"])],
    ["QUB", new Set(["ISL", "TKL"])],
  ]);
  const { changeSec, pairs } = changeCosts(new Map([[31, "NOP"], [6, "MOK"]]), linesAt, lineCodes, walks);
  assert.equal(changeSec.get("NOP"), 120);
  assert.deepEqual(pairs.NOP, { "ISL-TKL": 120 });
  // Mong Kok is cross-platform for Tsuen Wan↔Kwun Tong.
  assert.ok((changeSec.get("MOK") as number) <= 60);
  const none = changeCosts(new Map(), new Map([["QUB", new Set(["ISL", "TKL"])]]), lineCodes, walks);
  assert.equal(none.changeSec.get("QUB"), 180);
  assert.deepEqual(none.fallback, ["QUB"]);
});

test("service hours run to 24-27 after midnight", () => {
  assert.deepEqual(serviceHours(6 * 60 + 7, 58), [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]);
  assert.deepEqual(serviceHours(5 * 60 + 30, 70).slice(-2), [24, 25]);
});

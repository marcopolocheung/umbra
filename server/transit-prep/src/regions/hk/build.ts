/**
 * `build --region hk`: one `subway.json` shard holding MTR heavy rail and
 * Light Rail, plus a manifest, under `normalized/hk-<date>-<hash>/`.
 *
 * Cache-only, like the NYC build: it reads `raw/hk/` (sources and the planner
 * crawl, each with a receipt) and `raw/osm/`, and never the network. The
 * planner crawl is replayed from the cache with the same bisection `acquire`
 * ran, so a missing answer fails loudly instead of being guessed.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { generationId, SHARD_BUDGET_BYTES, type ShardRecord, stopBounds, TOTAL_BUDGET_BYTES, todayUtc } from "../../build";
import { attachEntrances, type EntranceStats } from "../../entrances";
import type { FeedVersion, StopNode, TransferEdge } from "../../model";
import { readOsm } from "../../osm";
import { attachStructure, buildStructureIndex, type StructureStats } from "../../structure";
import { buildSpatialStubs, SPATIAL_TRANSFER_RADIUS_M, SPATIAL_WALK_MPS } from "../../transfers";
import { requireRoot, sha256, writeJson } from "../../util";
import { buildFootwayGraph, promoteWalkable, WALK_PARAMS, type WalkedStats } from "../../walkability";
import { cachedPlanner, hkRawDir, readHkReceipts } from "./acquire";
import { parseFrequencyTable } from "./frequency";
import { lrVariants, mtrVariants, parseLrRoutes, parseMtrLines } from "./lines";
import { parseLrSchedule } from "./lrSchedule";
import { CHANGE_FALLBACK_SEC, MIN_HOP_SEC, type HkNormalized, normalizeHk } from "./normalize";
import { filterHkOsm, readHkStations, stationCoords, stopAreaDoors } from "./osm";
import { crawlVariant, type Hop, type InterchangeWalk, interchangeWalks, resolveRunTimes, routeHops, singleLineRoute } from "./planner";
import { EARLY_BEFORE_HOUR, EARLY_LATE_MIN, LATE_FROM_HOUR } from "./sources";

export interface HkBuildOptions {
  /** YYYYMMDD the representative dates start from; defaults to the build date. */
  referenceDate?: string;
}

const yyyymmdd = (iso: string): string => iso.slice(0, 10).replace(/-/g, "");

export async function buildHkGeneration(options?: HkBuildOptions): Promise<{
  generation: string;
  directory: string;
  stats: HkNormalized["stats"];
  structure?: StructureStats;
  entrances?: EntranceStats;
  walked?: WalkedStats;
  shardBytes: number;
}> {
  const root = requireRoot();
  const raw = hkRawDir();
  const receipts = await readHkReceipts();
  const read = (file: string): Promise<string> => readFile(join(raw, file), "utf8");
  const mtr = mtrVariants(parseMtrLines(await read("mtr_lines_and_stations.csv")));
  const lr = lrVariants(parseLrRoutes(await read("light_rail_routes_and_stops.csv")));
  const frequency = parseFrequencyTable(await read("train_service_index.html"));
  const lrSchedule = parseLrSchedule(await read("schedule_index.html"));

  const hops: Hop[] = [];
  const consumed = new Set<string>();
  /** The planner's numeric line ids, learnt from the single-line answers. */
  const lineCodes = new Map<number, string>();
  const spans = new Map<string, { first: string; last: string }>();
  for (const variant of mtr) {
    const ids = variant.stations.map((station) => station.id);
    const crawl = await crawlVariant(ids, cachedPlanner);
    if (crawl.failed.length > 0) throw new Error(`${variant.route} ${variant.variant}: no single-line planner answer for ${crawl.failed.join(", ")}`);
    hops.push(...crawl.hops);
    for (const [o, d] of crawl.queries) {
      consumed.add(`${o}-${d}`);
      const line = singleLineRoute(await cachedPlanner(o, d), ids.slice(ids.indexOf(o), ids.indexOf(d) + 1))?.path[0]?.lineID;
      if (line !== undefined) lineCodes.set(line, variant.route);
    }
    const whole = await cachedPlanner(ids[0] as number, ids.at(-1) as number);
    if (whole.firstTrain?.time && whole.lastTrain?.time) {
      spans.set(`${variant.route}\t${variant.variant}`, { first: whole.firstTrain.time, last: whole.lastTrain.time });
    }
  }
  // Every route of every other cached answer is another reading of the hops it
  // rides. The planner rounds cumulative minutes per query, so one hop reads
  // 2 min from Central and 3 from Kennedy Town (WAC→CAB); more starting points
  // average that rounding out.
  const interchanges: InterchangeWalk[] = [];
  for (const receipt of receipts.planner) {
    const response = await cachedPlanner(receipt.origin, receipt.destination);
    interchanges.push(...interchangeWalks(response));
    if (consumed.has(`${receipt.origin}-${receipt.destination}`)) continue;
    for (const route of response.routes ?? []) hops.push(...routeHops(route));
  }

  const osm = await readOsm();
  if (!osm) throw new Error("no OSM cache: station coordinates come from it (run osm -- --region hk)");
  const refs = new Set([...mtr, ...lr].map((variant) => variant.route));
  const hkOsm = filterHkOsm(osm, refs);
  const coords = stationCoords(
    await readHkStations(),
    new Map(mtr.flatMap((variant) => variant.stations.map((station) => [station.code, station.name] as const))),
    new Set(lr.flatMap((variant) => variant.stations.map((station) => station.id))),
  );

  const normalized = normalizeHk({
    mtr,
    lr,
    runTimes: resolveRunTimes(hops),
    spans,
    interchanges,
    lineCodes,
    frequency,
    lrSchedule,
    coords,
    relations: hkOsm.relations,
    ways: hkOsm.ways,
    referenceDate: options?.referenceDate ?? todayUtc(),
  });

  const structured = attachStructure(normalized.edges, normalized.stops, buildStructureIndex(hkOsm.relations, hkOsm.ways), {
    alongGeom: true,
  });
  let stops: StopNode[] = normalized.stops;
  let entranceStats: EntranceStats | undefined;
  if (hkOsm.stopAreas && hkOsm.entrances) {
    const routesByStop = new Map<string, Set<string>>();
    for (const edge of normalized.edges) {
      for (const id of [edge.from, edge.to]) routesByStop.set(id, (routesByStop.get(id) ?? new Set()).add(edge.route));
    }
    const joined = attachEntrances(stops, routesByStop, {
      relations: hkOsm.relations,
      ways: hkOsm.ways,
      stopAreas: hkOsm.stopAreas,
      entrances: hkOsm.entrances,
    });
    const byStopArea = stopAreaDoors(joined.stops, hkOsm.stopAreas, hkOsm.entrances);
    entranceStats = {
      ...joined.stats,
      resolved: joined.stats.resolved + byStopArea.recovered.length,
      doors: byStopArea.stops.reduce((sum, stop) => sum + (stop.id.startsWith("mtr:") ? (stop.entrances?.length ?? 0) : 0), 0),
      unresolved: joined.stats.unresolved.filter((id) => !byStopArea.recovered.includes(id)),
    };
    // A Light Rail stop is an open platform at street level: the stop point is
    // the way in, which is what an empty door list tells the client. An MTR
    // station left empty is not "no door" — HK maps doors everywhere, they just
    // could not be attributed — so it publishes none, which reads as unknown
    // and lets the client look for doors itself.
    stops = byStopArea.stops.map((stop) => {
      if (stop.id.startsWith("lr:")) return { ...stop, entrances: [] };
      if ((stop.entrances ?? []).length > 0) return stop;
      const { entrances: _unattributed, ...rest } = stop;
      return rest;
    });
  }

  const stubs = buildSpatialStubs(
    stops.filter((stop) => stop.id.startsWith("mtr:")),
    stops.filter((stop) => stop.id.startsWith("lr:")),
  );
  let transfers: TransferEdge[] = stubs;
  let walked: (WalkedStats & { footwaysSha256: string }) | undefined;
  if (osm.footways && osm.footwaysSha256) {
    const promoted = promoteWalkable(stubs, stops, buildFootwayGraph(osm.footways));
    transfers = promoted.transfers;
    walked = { ...promoted.stats, footwaysSha256: osm.footwaysSha256 };
  }

  const plannerSha = sha256(
    new TextEncoder().encode(receipts.planner.map((receipt) => `${receipt.origin}-${receipt.destination}\t${receipt.sha256}`).join("\n")),
  );
  const plannerAt = receipts.planner.map((receipt) => receipt.fetchedAt).sort();
  const feeds: FeedVersion[] = [
    ...receipts.sources.map((source) => ({
      id: source.id,
      version: source.lastModified !== "unrecorded" ? source.lastModified : source.fetchedAt,
      startDate: yyyymmdd(source.fetchedAt),
      // No MTR source declares a validity window, and the client reads an
      // eight-digit endDate as an expiry it would show the rider.
      endDate: "",
      sha256: source.sha256,
    })),
    {
      id: "mtr-trip-planner",
      version: `${receipts.planner.length} answers`,
      startDate: yyyymmdd(plannerAt[0] ?? ""),
      endDate: "",
      sha256: plannerSha,
    },
  ];

  const shard = {
    kind: "subway",
    feeds,
    stops,
    edges: structured.edges,
    routes: normalized.routes,
    headways: normalized.headways,
    transfers,
    stats: normalized.stats,
  };
  const bytes = new TextEncoder().encode(JSON.stringify(shard));
  if (bytes.length > SHARD_BUDGET_BYTES) throw new Error(`subway.json: ${bytes.length} bytes exceeds ${SHARD_BUDGET_BYTES} budget`);
  const record: ShardRecord = {
    key: "subway.json",
    bytes: bytes.length,
    sha256: sha256(bytes),
    stops: stops.length,
    edges: shard.edges.length,
    routes: shard.routes.length,
    bounds: stopBounds("subway.json", stops),
  };
  const generation = generationId(feeds, [record], new Date(), "hk");
  const directory = join(root, "normalized", generation);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "subway.json"), bytes);

  const days = normalized.representativeDates;
  const manifest = {
    generation,
    createdAt: new Date().toISOString(),
    schedulesAsOf: Object.fromEntries(feeds.map((feed) => [feed.id, { version: feed.version, startDate: feed.startDate, endDate: feed.endDate }])),
    headwayDates: { referenceDate: options?.referenceDate ?? todayUtc(), subway: days },
    feeds,
    shards: [record],
    budgets: { shardBytes: SHARD_BUDGET_BYTES, totalBytes: TOTAL_BUDGET_BYTES },
    constants: {
      spatialTransferRadiusM: SPATIAL_TRANSFER_RADIUS_M,
      spatialWalkMps: SPATIAL_WALK_MPS,
      minHopSec: MIN_HOP_SEC,
      changeFallbackSec: CHANGE_FALLBACK_SEC,
      amPeakFromHour: 7,
      amPeakToHour: 9,
      pmPeakFromHour: 17,
      pmPeakToHour: 19,
      earlyBeforeHour: EARLY_BEFORE_HOUR,
      lateFromHour: LATE_FROM_HOUR,
      earlyLateHeavyRailMin: EARLY_LATE_MIN.heavyRail,
      earlyLateLightRailMin: EARLY_LATE_MIN.lightRail,
      /** Next Train's UP is direction 0, DOWN is 1; Light Rail CSV direction 1 is 0, 2 is 1. */
      directionUp: 0,
      directionDown: 1,
      ...(walked
        ? {
            walkedDetourRatio: WALK_PARAMS.detourRatio,
            walkedDetourSlackM: WALK_PARAMS.detourSlackM,
            walkedSnapM: WALK_PARAMS.snapM,
            ...(osm.receipt.footways?.radiusM !== undefined ? { walkedFootwayRadiusM: osm.receipt.footways.radiusM } : {}),
          }
        : {}),
    },
    ...(walked ? { walkedTransfers: walked } : {}),
    notes: [
      "MTR publishes no machine-readable timetable. Station order comes from MTR open data (data.gov.hk terms, attributed: MTR Corporation); station positions, doors and track structure from OpenStreetMap (ODbL).",
      "MTR heavy-rail run times come from MTR's Trip Planner (weekday-morning basis, one-minute resolution). Its first hop is padded, so each hop is taken where it is ridden mid-journey, or from the opposite direction's mid-journey reading; failing both, from a ride straight after a change with the planner's walk taken off, which can still hold some wait (planner-after-change). stats.edgeProvenance counts which.",
      "MTR sources publish no validity window, so feeds carry no endDate: these times have no expiry date to show, and none is claimed.",
      "Light Rail run times are the differences between consecutive stops in MTR's Light Rail schedule (first and last train, averaged, one-minute resolution, never below minHopSec). A hop the schedule cannot time runs at the network's scheduled mean speed over its distance, counted as lr-distance.",
      `Headways are MTR's published average train frequencies, not a dated timetable: a range is read as its midpoint and "a / b" as the trunk's a. Weekday hours ${7}-${9} are the morning peak and ${17}-${19} the evening peak; before ${EARLY_BEFORE_HOUR}:00 and from ${LATE_FROM_HOUR}:00 the frequency table's footnote maxima apply (${EARLY_LATE_MIN.heavyRail} min heavy rail, ${EARLY_LATE_MIN.lightRail} min Light Rail). Each headway date in headwayDates is a representative of its day type, not a schedule for that date. A branch shares its line's headway.`,
      "Hours outside each line's service span are absent: heavy rail from the planner's first and last train out of each terminus, Light Rail from the schedule's first and last trains. Headway hours are service-day hours 0-27; hours 24-27 are the early morning of headwayDates.subway[dayType].nextDate.",
      `Stops carry changeSec, MTR's own walking minutes for changing line there (the Trip Planner, on routes that change line once; the median across a station's line pairs). Multi-line stations the planner never routed a change at take ${CHANGE_FALLBACK_SEC} s, listed in stats.changeFallback.`,
      "Public holidays run Sunday service in Hong Kong; this generation does not mark them, so a holiday reads as its weekday.",
      ...(entranceStats
        ? [
            "MTR stations carry entrances joined from OpenStreetMap stop areas (by platform, then by the stop area's ref or name). A station whose doors could not be attributed carries no entrances field, which means unknown. Light Rail stops are street-level platforms and carry an empty list: the stop point is the way in.",
          ]
        : []),
      "Edge structure is joined from OpenStreetMap along each edge's sliced track; an edge with no structure field is unknown, not at grade.",
      ...(walked
        ? [
            "A change between MTR and Light Rail is offered only where OpenStreetMap's footpaths connect one of the station's own doors to the Light Rail stop (see constants.walked*); its time is that walk at spatialWalkMps and is a lower bound.",
          ]
        : []),
    ],
  };
  await writeJson(join(directory, "manifest.json"), manifest);
  return {
    generation,
    directory,
    stats: normalized.stats,
    structure: structured.stats,
    ...(entranceStats ? { entrances: entranceStats } : {}),
    ...(walked ? { walked } : {}),
    shardBytes: bytes.length,
  };
}

/**
 * `osm --region hk`: the OSM the Hong Kong build needs, cached exactly as the
 * NYC step caches its own (`raw/osm/`, one receipt), so the shared structure,
 * entrance and walkability joins and `verify` read it unchanged. One addition:
 * `stations.json`, because the MTR CSVs carry no coordinates — every station
 * position comes from OSM, joined by `ref`.
 *
 * - MTR stations are `railway=station` with `ref` = the station code (`SYP`),
 *   on a node or, at Tuen Mun, a way; `out center` covers both. Stop areas
 *   carry the same `ref` and are the fallback.
 * - Light Rail stops are `railway=station` + `station=light_rail` with `ref` =
 *   the CSV Stop ID, zero-padded (`001`).
 * - Three stations carried no `ref` on 2026-12-05 (Sheung Shui, Heng Fa Chuen,
 *   Lai King), so an MTR-network station whose `name:en` is the CSV's English
 *   name is the last resort.
 *
 * **Shenzhen is inside the bbox.** Its metro relations sit beside MTR's, and
 * one Shenzhen line is MTR-operated, so an operator match is no filter. Two
 * filters apply (`filterHkOsm`): a relation counts only when its `ref` is an
 * MTR line code or Light Rail route, and nothing north of the Shenzhen River
 * (lat > 22.54) is kept. Lo Wu (22.528) and Lok Ma Chau (22.515) sit south of
 * that line.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isUnusable, type OsmNode, type StationEntrance } from "../../entrances";
import type { StopNode } from "../../model";
import { MAX_STATION_ENTRANCES } from "../../verify";
import { FOOTWAY_FILTER, FOOTWAY_RADIUS_M, type OsmCache, type OsmReceipt, overpassPatiently, writeOsmCache } from "../../osm";
import type { OsmRelation, OsmWay } from "../../structure";
import { haversineMeters, json, requireRoot, sha256, writeJson } from "../../util";
import type { FootwayWay } from "../../walkability";
import { hkRawDir } from "./acquire";
import { lrVariants, mtrVariants, parseLrRoutes, parseMtrLines } from "./lines";

/** The city registry's Hong Kong bounds (`app/lib/city/registry.ts`). */
export const HK_BBOX = { south: 22.13, west: 113.82, north: 22.57, east: 114.45 };
export const SHENZHEN_RIVER_LAT = 22.54;
/** An MTR station whose door area may hold a Light Rail stop worth walking to. */
const INTERCHANGE_ANCHOR_M = 300;

const bbox = (): string => `${HK_BBOX.south},${HK_BBOX.west},${HK_BBOX.north},${HK_BBOX.east}`;
const ROUTES = `rel["type"="route"]["route"~"^(subway|light_rail|train)$"](${bbox()})`;
const RELATIONS_QL = (): string => `[out:json][timeout:240];${ROUTES};out body;`;
const WAYS_QL = (): string => `[out:json][timeout:240];${ROUTES};way(r);out tags geom;`;
/** Stop areas holding at least one door, and every door: the entrance join's inputs. */
const STOP_AREAS_QL = (): string =>
  `[out:json][timeout:240];node["railway"="subway_entrance"](${bbox()})->.e;rel(bn.e)["public_transport"="stop_area"]->.s;.s out body;.e out body;`;
const STATIONS_QL = (): string =>
  `[out:json][timeout:240];(nwr["railway"="station"]["ref"](${bbox()});nwr["railway"="station"]["network"~"MTR"](${bbox()});rel["public_transport"="stop_area"]["ref"](${bbox()}););out tags center;`;
const FOOTWAYS_QL = (anchors: { lat: number; lon: number }[]): string =>
  `[out:json][timeout:180];(${anchors
    .map((a) => `way${FOOTWAY_FILTER}(around:${FOOTWAY_RADIUS_M},${a.lat.toFixed(6)},${a.lon.toFixed(6)});`)
    .join("")});out skel geom qt;`;

/** A station-ish element as `out tags center` returns it. */
export interface OsmStationElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

const pointOf = (element: OsmStationElement): { lat: number; lon: number } | null => {
  const lat = element.lat ?? element.center?.lat;
  const lon = element.lon ?? element.center?.lon;
  return lat === undefined || lon === undefined ? null : { lat, lon };
};

const north = (lat: number): boolean => lat > SHENZHEN_RIVER_LAT;

/** Drops Shenzhen: relations with no MTR `ref`, and anything north of the river. */
export function filterHkOsm<T extends Pick<OsmCache, "relations" | "ways"> & Partial<OsmCache>>(
  cache: T,
  refs: Set<string>,
): T {
  return {
    ...cache,
    relations: cache.relations.filter((relation) => refs.has(relation.tags?.ref ?? "")),
    ways: cache.ways.filter((way) => (way.geometry ?? []).some((point) => !north(point.lat))),
    ...(cache.entrances ? { entrances: cache.entrances.filter((door) => !north(door.lat)) } : {}),
  };
}

const nameKey = (name: string): string =>
  name
    .replace(/ Station$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/**
 * Station coordinates keyed by stop id (`mtr:CEN`, `lr:920`). A heavy-rail
 * station prefers its `railway=station` element, then a stop area with the
 * same `ref`, then an MTR-network station of the same English name; the lowest
 * OSM id wins a tie, so a rebuild reproduces.
 */
export function stationCoords(
  elements: OsmStationElement[],
  mtrNames: Map<string, string>,
  lrIds: Set<number>,
): Map<string, { lat: number; lon: number }> {
  const mtrCodes = new Set(mtrNames.keys());
  const sorted = [...elements].sort((a, b) => a.id - b.id);
  const coords = new Map<string, { lat: number; lon: number }>();
  const take = (id: string, point: { lat: number; lon: number } | null): void => {
    if (point && !north(point.lat) && !coords.has(id)) coords.set(id, point);
  };
  for (const element of sorted) {
    const tags = element.tags ?? {};
    if (tags.railway !== "station" || !tags.ref) continue;
    if (tags.station === "light_rail" || tags.light_rail === "yes") {
      const id = Number(tags.ref);
      if (Number.isInteger(id) && lrIds.has(id)) take(`lr:${id}`, pointOf(element));
    } else if (mtrCodes.has(tags.ref)) {
      take(`mtr:${tags.ref}`, pointOf(element));
    }
  }
  for (const element of sorted) {
    const tags = element.tags ?? {};
    if (tags.public_transport === "stop_area" && tags.ref && mtrCodes.has(tags.ref)) {
      take(`mtr:${tags.ref}`, pointOf(element));
    }
  }
  const byName = new Map([...mtrNames].map(([code, name]) => [nameKey(name), code]));
  for (const element of sorted) {
    const tags = element.tags ?? {};
    if (tags.railway !== "station" || tags.station === "light_rail" || !/MTR/.test(tags.network ?? "")) continue;
    const code = byName.get(nameKey(tags["name:en"] ?? ""));
    if (code) take(`mtr:${code}`, pointOf(element));
  }
  return coords;
}

export async function readHkStations(): Promise<OsmStationElement[]> {
  return json<OsmStationElement[]>(join(requireRoot(), "raw", "osm", "stations.json"));
}

const elementsOf = (body: string): any[] => JSON.parse(body).elements ?? [];

/** Network step; run deliberately. Writes `raw/osm/` and `raw/osm/stations.json`. */
export async function acquireHkOsm(): Promise<OsmReceipt & { stations: { count: number; resolved: number; bytes: number; sha256: string } }> {
  const relationsResponse = await overpassPatiently(RELATIONS_QL(), "hk relations");
  const waysResponse = await overpassPatiently(WAYS_QL(), "hk ways");
  const stopAreasResponse = await overpassPatiently(STOP_AREAS_QL(), "hk stop areas");
  const stationsResponse = await overpassPatiently(STATIONS_QL(), "hk stations");

  const relations = elementsOf(relationsResponse.body).filter((e) => e.type === "relation") as OsmRelation[];
  const ways = elementsOf(waysResponse.body).filter((e) => e.type === "way") as OsmWay[];
  const stopAreaElements = elementsOf(stopAreasResponse.body);
  const stopAreas = stopAreaElements.filter((e) => e.type === "relation") as OsmRelation[];
  const entrances = stopAreaElements.filter((e) => e.type === "node") as OsmNode[];
  const stations = elementsOf(stationsResponse.body) as OsmStationElement[];
  for (const [label, list] of [
    ["route relations", relations],
    ["route ways", ways],
    ["stop areas", stopAreas],
    ["entrances", entrances],
    ["stations", stations],
  ] as const) {
    if (list.length === 0) throw new Error(`OSM returned no HK ${label}`);
  }

  // Footways only where an MTR station has a Light Rail stop beside it: the
  // only walked change this build offers is MTR↔LR.
  const mtr = mtrVariants(parseMtrLines(await readFile(join(hkRawDir(), "mtr_lines_and_stations.csv"), "utf8")));
  const lr = lrVariants(parseLrRoutes(await readFile(join(hkRawDir(), "light_rail_routes_and_stops.csv"), "utf8")));
  const coords = stationCoords(
    stations,
    new Map(mtr.flatMap((variant) => variant.stations.map((station) => [station.code, station.name] as const))),
    new Set(lr.flatMap((variant) => variant.stations.map((station) => station.id))),
  );
  const lrPoints = [...coords].filter(([id]) => id.startsWith("lr:")).map(([, point]) => point);
  const anchors = [...coords]
    .filter(([id]) => id.startsWith("mtr:"))
    .map(([, point]) => point)
    .filter((point) => lrPoints.some((stop) => haversineMeters(point.lat, point.lon, stop.lat, stop.lon) <= INTERCHANGE_ANCHOR_M));
  const footwayResponse = await overpassPatiently(FOOTWAYS_QL(anchors), "hk footways");
  const byId = new Map<number, FootwayWay>();
  for (const element of JSON.parse(footwayResponse.body).elements ?? []) {
    if (element.type !== "way" || byId.has(element.id)) continue;
    const nodes = element.nodes as number[];
    const geometry = element.geometry as { lat: number; lon: number }[];
    if (!Array.isArray(nodes) || !Array.isArray(geometry) || nodes.length !== geometry.length) continue;
    byId.set(element.id, { id: element.id, nodes, coords: geometry.flatMap((point) => [point.lat, point.lon]) });
  }
  const footways = [...byId.values()].sort((a, b) => a.id - b.id);
  const footwayBytes = new TextEncoder().encode(JSON.stringify(footways));
  const stationBytes = new TextEncoder().encode(stationsResponse.body);
  const digest = (body: string): string => sha256(new TextEncoder().encode(body));

  const receipt: OsmReceipt = {
    fetchedAt: new Date().toISOString(),
    endpoint: waysResponse.endpoint,
    bbox: HK_BBOX,
    relations: { count: relations.length, bytes: relationsResponse.body.length, sha256: digest(relationsResponse.body) },
    ways: { count: ways.length, bytes: waysResponse.body.length, sha256: digest(waysResponse.body) },
    stopAreas: {
      count: stopAreas.length,
      entrances: entrances.length,
      bytes: stopAreasResponse.body.length,
      sha256: digest(stopAreasResponse.body),
    },
    footways: {
      count: footways.length,
      anchors: anchors.length,
      radiusM: FOOTWAY_RADIUS_M,
      filter: FOOTWAY_FILTER,
      bytes: footwayBytes.length,
      sha256: sha256(footwayBytes),
    },
  };
  const stationsReceipt = { count: stations.length, resolved: coords.size, bytes: stationBytes.length, sha256: sha256(stationBytes) };
  await writeOsmCache({ relations, ways, stopAreas, entrances, footways, receipt: { ...receipt, stations: stationsReceipt } as OsmReceipt });
  await writeJson(join(requireRoot(), "raw", "osm", "stations.json"), stations);
  return { ...receipt, stations: stationsReceipt };
}

/** The farthest a stop area's door may stand from its station point and still be its door. */
const MAX_DOOR_M = 800;

/**
 * Doors for the MTR stations the shared platform join left empty.
 *
 * NYC route relations list their platforms, which is what `attachEntrances`
 * walks; Hong Kong's list stop *nodes* (155 against 6 platform ways on the
 * Island, Tsuen Wan and Kwun Tong lines), so that join finds little here. HK
 * stop areas name their station instead: `ref` = the station code, or failing
 * that the station's English name, in `name:en` or the bilingual `name`. Doors past `MAX_DOOR_M` are not taken, so a
 * namesake elsewhere cannot lend its doors.
 */
export function stopAreaDoors(
  stops: StopNode[],
  stopAreas: OsmRelation[],
  entrances: OsmNode[],
): { stops: StopNode[]; recovered: string[] } {
  const doorById = new Map(entrances.map((door) => [door.id, door]));
  const recovered: string[] = [];
  const out = stops.map((stop) => {
    if (!stop.id.startsWith("mtr:") || (stop.entrances ?? []).length > 0) return stop;
    const code = stop.id.slice("mtr:".length);
    // `name` is bilingual ("青衣 Tsing Yi"); the key keeps only its English.
    const areas = stopAreas.filter(
      (area) =>
        area.tags?.ref === code ||
        [area.tags?.["name:en"], area.tags?.name].some((name) => name !== undefined && nameKey(name) === nameKey(stop.name)),
    );
    const doors = new Map<number, { door: OsmNode; distM: number }>();
    for (const area of areas) {
      for (const member of area.members ?? []) {
        const door = member.type === "node" ? doorById.get(member.ref) : undefined;
        if (!door || doors.has(door.id) || isUnusable(door.tags)) continue;
        const distM = haversineMeters(stop.lat, stop.lon, door.lat, door.lon);
        if (distM <= MAX_DOOR_M) doors.set(door.id, { door, distM });
      }
    }
    if (doors.size === 0) return stop;
    recovered.push(stop.id);
    const nearest = [...doors.values()].sort((a, b) => a.distM - b.distM || a.door.id - b.door.id).slice(0, MAX_STATION_ENTRANCES);
    const list: StationEntrance[] = nearest.map(({ door }) => ({
      lat: door.lat,
      lon: door.lon,
      ...(door.tags?.entrance === "exit" ? { exitOnly: true as const } : {}),
    }));
    return { ...stop, entrances: list };
  });
  return { stops: out, recovered };
}

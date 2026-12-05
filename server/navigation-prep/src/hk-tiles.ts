import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { GeoJSONVT } from "@maplibre/geojson-vt";
import { fromGeojsonVt } from "@maplibre/vt-pbf";
import { md5Hex, r2Store, type PublishStore } from "./publish";
import {
  HK_BUILDINGS_ATTRIBUTION,
  hkBuildingsFromNdjson,
  readHkBuildingsReceipt,
  type HkBuilding,
} from "./sources/buildings/hk-landsd";
import { histogram, type Histogram } from "./stats";
import { requireRoot, sha256Hex } from "./util";

/**
 * HK buildings as vector tiles (Track K, K1).
 *
 * One MVT layer named `building` with `render_height`, so the client reads it
 * with the same `prismsFromTileFeatures` / `buildingHeightM` it uses on
 * MapTiler's layer. z13–16 (MapLibre overzooms past 16), extent 4096, buffer
 * 64; geojson-vt never simplifies at its max zoom, so z16 carries the source
 * geometry exactly. Encoded in Node, deterministic, no native tools.
 *
 * Layout: `tiles/hk-buildings/<gen>/{z}/{x}/{y}.pbf`, a full tile index
 * (`tiles.json`, bytes and SHA-256 per tile), a small `manifest.json` that
 * pins the index by digest, and the mutable `tiles/hk-buildings/current.json`
 * pointer, published strictly last. The generation id hashes the tile index,
 * so the same buildings always land under the same name.
 */

export const HK_TILE_LAYER = "building";
export const HK_TILE_MINZOOM = 13;
export const HK_TILE_MAXZOOM = 16;
export const HK_TILE_EXTENT = 4096;
export const HK_TILE_BUFFER = 64;
/**
 * geojson-vt simplification tolerance (tile units) at z13 only. The default 3
 * put four dense z13 tiles (Mong Kok, Central) at up to 780 KB; 6 keeps the
 * largest at ~440 KB by dropping rings under roughly 50 m², whose shadows are
 * sub-pixel at that zoom. z14–16 keep the default, and z16 is exact.
 */
export const HK_Z13_TOLERANCE = 6;
/** Uncompressed; a tile above it fails the build. */
export const HK_MAX_TILE_BYTES = 500_000;

export const HK_TILE_PREFIX = "tiles/hk-buildings";
export const hkTilePointerKey = `${HK_TILE_PREFIX}/current.json`;

export function hkTileKey(generation: string, path: string): string {
  return `${HK_TILE_PREFIX}/${generation}/${path}`;
}

export interface HkTileBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface HkTile {
  z: number;
  x: number;
  y: number;
  bytes: Uint8Array;
  sha256: string;
}

export interface HkTileManifest {
  version: 1;
  dataset: "hk-buildings";
  generation: string;
  release: string;
  source: { url: string; filename: string; bytes: number; sha256: string } | null;
  attribution: string;
  /** Method and stated limits, for anyone reading the dataset rather than this code. */
  notes: string[];
  layer: typeof HK_TILE_LAYER;
  minzoom: number;
  maxzoom: number;
  extent: number;
  buffer: number;
  bounds: HkTileBounds;
  counts: { buildings: number; byHeightSource: Histogram; byBlockType: Histogram };
  /** The tallest published height: how far a caster can reach, for K1's optimal QUERY_PAD_M. */
  maxHeightM: number;
  tiles: { count: number; totalBytes: number; maxBytes: number; byZoom: Histogram };
  tileIndexPath: "tiles.json";
  tileIndexSha256: string;
}

export const HK_TILE_NOTES = [
  "render_height is each building's own height, LandsD TopHeight − BaseHeight (both mPD), rounded to 0.1 m.",
  "Missing or implausible heights (≤ 0 or > 520 m) fall back to Storeys × 3.1 m, then the median of the block type; Temporary Structures without heights take 3.0 m. These are counted as heightSource fallback.",
  "Flat-earth: on a slope a building's shadow falls on ground above or below its own base, which is not corrected (tens of metres at Mid-Levels).",
  "Open-sided Structures are not in this layer; z13 tiles drop rings under ~50 m² (simplification tolerance 6).",
];

export interface HkTilePointer {
  version: 1;
  dataset: "hk-buildings";
  generation: string;
  manifestPath: string;
  manifestSha256: string;
  minzoom: number;
  maxzoom: number;
  bounds: HkTileBounds;
}

export function tileForLngLat(lng: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return [x, y];
}

function toFeatureCollection(buildings: HkBuilding[]): GeoJSON.FeatureCollection {
  // Identity order, so tile bytes never depend on the order records arrived in.
  const ordered = [...buildings].sort((a, b) => a.hkId - b.hkId);
  return {
    type: "FeatureCollection",
    features: ordered.map((building) => ({
      type: "Feature",
      geometry: { type: "MultiPolygon", coordinates: building.polygons },
      properties: {
        // Unknown heights ship without one, so the client's default applies
        // exactly as it does to an untagged MapTiler building.
        ...(building.heightM !== null ? { render_height: building.heightM } : {}),
        render_min_height: 0,
        hk_id: building.hkId,
        block: building.block,
      },
    })),
  };
}

function indexFor(buildings: HkBuilding[], maxZoom = HK_TILE_MAXZOOM, tolerance = 3): GeoJSONVT {
  return new GeoJSONVT(toFeatureCollection(buildings), {
    maxZoom,
    indexMaxZoom: HK_TILE_MINZOOM,
    tolerance,
    extent: HK_TILE_EXTENT,
    buffer: HK_TILE_BUFFER,
  });
}

function encode(index: GeoJSONVT, z: number, x: number, y: number): Uint8Array | null {
  const tile = index.getTile(z, x, y);
  if (!tile || tile.features.length === 0) return null;
  return fromGeojsonVt({ [HK_TILE_LAYER]: tile }, { version: 2, extent: HK_TILE_EXTENT });
}

/** z13 comes from its own index, simplified harder (`HK_Z13_TOLERANCE`); z14–16 from the main one. */
function indexesFor(buildings: HkBuilding[]): (z: number) => GeoJSONVT {
  const main = indexFor(buildings);
  // maxZoom 14, not 13: geojson-vt never simplifies at its own max zoom.
  const low = indexFor(buildings, HK_TILE_MINZOOM + 1, HK_Z13_TOLERANCE);
  return (z) => (z === HK_TILE_MINZOOM ? low : main);
}

export function encodeHkTile(buildings: HkBuilding[], z: number, x: number, y: number): Uint8Array | null {
  return encode(indexesFor(buildings)(z), z, x, y);
}

/** Every max-zoom tile a building (plus the tile buffer) touches, then their parents. */
function candidateTiles(buildings: HkBuilding[]): Array<[number, number, number]> {
  const pad = HK_TILE_BUFFER / HK_TILE_EXTENT;
  const atMax = new Set<string>();
  for (const building of buildings) {
    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    for (const polygon of building.polygons)
      for (const [lng, lat] of polygon[0]) {
        west = Math.min(west, lng);
        east = Math.max(east, lng);
        south = Math.min(south, lat);
        north = Math.max(north, lat);
      }
    const [x0, y0] = tileForLngLat(west, north, HK_TILE_MAXZOOM);
    const [x1, y1] = tileForLngLat(east, south, HK_TILE_MAXZOOM);
    // A footprint within the buffer of a tile edge also draws in the neighbour.
    const dx = Math.ceil(pad);
    for (let x = x0 - dx; x <= x1 + dx; x += 1)
      for (let y = y0 - dx; y <= y1 + dx; y += 1) atMax.add(`${x}/${y}`);
  }
  const all = new Set<string>();
  for (const key of atMax) {
    const [x, y] = key.split("/").map(Number);
    for (let z = HK_TILE_MINZOOM; z <= HK_TILE_MAXZOOM; z += 1) {
      const shift = HK_TILE_MAXZOOM - z;
      all.add(`${z}/${x >> shift}/${y >> shift}`);
    }
  }
  return [...all]
    .map((key) => key.split("/").map(Number) as [number, number, number])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
}

function boundsOf(buildings: HkBuilding[]): HkTileBounds {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const building of buildings)
    for (const polygon of building.polygons)
      for (const [lng, lat] of polygon[0]) {
        west = Math.min(west, lng);
        east = Math.max(east, lng);
        south = Math.min(south, lat);
        north = Math.max(north, lat);
      }
  const down = (value: number) => Math.floor(value * 1e4) / 1e4;
  const up = (value: number) => Math.ceil(value * 1e4) / 1e4;
  return { south: down(south), west: down(west), north: up(north), east: up(east) };
}

export interface HkTileBuild {
  generation: string;
  tiles: HkTile[];
  tileIndex: string;
  manifest: HkTileManifest;
  manifestText: string;
  pointer: HkTilePointer;
}

export function buildHkTiles(
  buildings: HkBuilding[],
  options: { release: string; source?: HkTileManifest["source"]; maxTileBytes?: number },
): HkTileBuild {
  const budget = options.maxTileBytes ?? HK_MAX_TILE_BYTES;
  const indexAt = indexesFor(buildings);
  const tiles: HkTile[] = [];
  for (const [z, x, y] of candidateTiles(buildings)) {
    const bytes = encode(indexAt(z), z, x, y);
    if (!bytes) continue;
    if (bytes.byteLength > budget)
      throw new Error(`tile ${z}/${x}/${y} is ${bytes.byteLength} bytes and exceeds the per-tile budget of ${budget}`);
    tiles.push({ z, x, y, bytes, sha256: sha256Hex(bytes) });
  }
  const tileIndex = `${JSON.stringify({
    version: 1,
    tiles: tiles.map((tile) => [tile.z, tile.x, tile.y, tile.bytes.byteLength, tile.sha256]),
  })}\n`;
  const tileIndexSha256 = sha256Hex(tileIndex);
  const generation = `hk-bld-${options.release}-${tileIndexSha256.slice(0, 12)}`;
  const bounds = boundsOf(buildings);
  const manifest: HkTileManifest = {
    version: 1,
    dataset: "hk-buildings",
    generation,
    release: options.release,
    source: options.source ?? null,
    attribution: HK_BUILDINGS_ATTRIBUTION,
    notes: HK_TILE_NOTES,
    layer: HK_TILE_LAYER,
    minzoom: HK_TILE_MINZOOM,
    maxzoom: HK_TILE_MAXZOOM,
    extent: HK_TILE_EXTENT,
    buffer: HK_TILE_BUFFER,
    bounds,
    counts: {
      buildings: buildings.length,
      byHeightSource: histogram(buildings, (building) => building.heightSource),
      byBlockType: histogram(buildings, (building) => building.block),
    },
    maxHeightM: buildings.reduce((max, building) => Math.max(max, building.heightM ?? 0), 0),
    tiles: {
      count: tiles.length,
      totalBytes: tiles.reduce((sum, tile) => sum + tile.bytes.byteLength, 0),
      maxBytes: tiles.reduce((max, tile) => Math.max(max, tile.bytes.byteLength), 0),
      byZoom: histogram(tiles, (tile) => String(tile.z)),
    },
    tileIndexPath: "tiles.json",
    tileIndexSha256,
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const pointer: HkTilePointer = {
    version: 1,
    dataset: "hk-buildings",
    generation,
    manifestPath: hkTileKey(generation, "manifest.json"),
    manifestSha256: sha256Hex(manifestText),
    minzoom: HK_TILE_MINZOOM,
    maxzoom: HK_TILE_MAXZOOM,
    bounds,
  };
  return { generation, tiles, tileIndex, manifest, manifestText, pointer };
}

// ─── I/O: tiles and publish (region hk) ─────────────────────────────────────

function generationsDirectory(): string {
  return join(requireRoot(), "normalized", "hk-buildings");
}

/** Reads work/hk/buildings.ndjson (no network) and writes one generation. */
export async function hkTilesExecute() {
  const receipt = await readHkBuildingsReceipt();
  const buildings = hkBuildingsFromNdjson(
    await readFile(join(requireRoot(), "work", "hk", "buildings.ndjson"), "utf8"),
  );
  const built = buildHkTiles(buildings, {
    release: receipt.release,
    source: { url: receipt.url, filename: receipt.filename, bytes: receipt.bytes, sha256: receipt.sha256 },
  });
  const directory = generationsDirectory();
  const staging = join(directory, `.staging-${process.pid}`);
  const final = join(directory, built.generation);
  await rm(staging, { recursive: true, force: true });
  for (const tile of built.tiles) {
    await mkdir(join(staging, String(tile.z), String(tile.x)), { recursive: true });
    await writeFile(join(staging, String(tile.z), String(tile.x), `${tile.y}.pbf`), tile.bytes);
  }
  await writeFile(join(staging, "tiles.json"), built.tileIndex);
  await writeFile(join(staging, "manifest.json"), built.manifestText);
  await writeFile(join(staging, "pointer.json"), `${JSON.stringify(built.pointer, null, 2)}\n`);
  await rm(final, { recursive: true, force: true });
  await rename(staging, final);
  return { generation: built.generation, directory: final, manifest: built.manifest, pointer: built.pointer };
}

export interface HkPublishObject {
  key: string;
  file: string;
  bytes: number;
  sha256: string;
  contentType: string;
  cacheControl: string;
}

const IMMUTABLE = "public, max-age=31536000, immutable";
const POINTER = "public, max-age=60";

async function latestHkGeneration(): Promise<string> {
  const { readdir } = await import("node:fs/promises");
  const names = (await readdir(generationsDirectory())).filter((name) => name.startsWith("hk-bld-")).sort();
  if (names.length === 0) throw new Error("no hk-buildings generation built; run tiles --region hk");
  return names[names.length - 1];
}

/**
 * The ordered upload plan, verified against the local tile index: every tile,
 * then the index, then the manifest, then the pointer — strictly last. No
 * network, no credentials.
 */
export async function publishHkTilesPlan(requested?: string) {
  const generation = requested ?? (await latestHkGeneration());
  const directory = join(generationsDirectory(), generation);
  const manifestText = await readFile(join(directory, "manifest.json"), "utf8");
  const manifest = JSON.parse(manifestText) as HkTileManifest;
  const tileIndex = await readFile(join(directory, "tiles.json"), "utf8");
  if (manifest.generation !== generation) throw new Error("manifest names another generation");
  if (sha256Hex(tileIndex) !== manifest.tileIndexSha256) throw new Error("tiles.json does not match the manifest");
  const pointerText = await readFile(join(directory, "pointer.json"), "utf8");
  const pointer = JSON.parse(pointerText) as HkTilePointer;
  if (pointer.manifestSha256 !== sha256Hex(manifestText)) throw new Error("pointer does not match the manifest");

  const objects: HkPublishObject[] = [];
  for (const [z, x, y, bytes, sha256] of (JSON.parse(tileIndex) as { tiles: [number, number, number, number, string][] }).tiles) {
    const file = join(directory, String(z), String(x), `${y}.pbf`);
    const local = new Uint8Array(await readFile(file));
    if (local.byteLength !== bytes || sha256Hex(local) !== sha256) throw new Error(`${z}/${x}/${y}.pbf drifted from tiles.json`);
    objects.push({ key: hkTileKey(generation, `${z}/${x}/${y}.pbf`), file, bytes, sha256, contentType: "application/x-protobuf", cacheControl: IMMUTABLE });
  }
  for (const name of ["tiles.json", "manifest.json"]) {
    const text = name === "tiles.json" ? tileIndex : manifestText;
    objects.push({ key: hkTileKey(generation, name), file: join(directory, name), bytes: Buffer.byteLength(text), sha256: sha256Hex(text), contentType: "application/json", cacheControl: IMMUTABLE });
  }
  objects.push({ key: hkTilePointerKey, file: join(directory, "pointer.json"), bytes: Buffer.byteLength(pointerText), sha256: sha256Hex(pointerText), contentType: "application/json", cacheControl: POINTER });
  return {
    mode: "dry-run" as const,
    generation,
    count: objects.length,
    bytes: objects.reduce((sum, object) => sum + object.bytes, 0),
    first: objects[0].key,
    last: objects[objects.length - 1].key,
    counts: manifest.counts,
    tiles: manifest.tiles,
    objects,
    note: "tiles upload first and tiles/hk-buildings/current.json is promoted strictly last; run publish --region hk --execute to upload",
  };
}

/** Uploads the plan in order, resuming past identical stored copies; the pointer goes last. */
export async function publishHkTilesExecute(requested?: string, store?: PublishStore) {
  const plan = await publishHkTilesPlan(requested);
  const bucket = process.env.R2_NAVIGATION_BUCKET;
  if (!store && !bucket) throw new Error("R2_NAVIGATION_BUCKET must be set");
  const target = store ?? r2Store(bucket!);
  let uploaded = 0;
  let resumed = 0;
  for (const object of plan.objects) {
    const bytes = new Uint8Array(await readFile(object.file));
    const existing = await target.head(object.key);
    if (object.cacheControl === IMMUTABLE && existing && existing.size === object.bytes && existing.etag === md5Hex(bytes)) {
      resumed += 1;
      continue;
    }
    await target.put(object.key, bytes, object.contentType, object.cacheControl);
    const stored = await target.head(object.key);
    if (!stored || stored.size !== object.bytes || stored.etag !== md5Hex(bytes))
      throw new Error(`upload verification failed for ${object.key}`);
    uploaded += 1;
  }
  return { mode: "execute" as const, generation: plan.generation, uploaded, resumed, pointer: hkTilePointerKey };
}

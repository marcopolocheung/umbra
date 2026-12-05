import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dedupeAndClose, ringArea } from "../../buildings";
import { canonicalJson } from "../../canonical";
import { histogram, median, type Histogram } from "../../stats";
import { fileSha256, requireRoot } from "../../util";

/**
 * Hong Kong LandsD `Building` → normalized caster records (Track K, K1).
 *
 * Written once, here, and reused by the K5 navigation region. Policy:
 *
 * - Heights are metres above Hong Kong Principal Datum (mPD), not above
 *   ground, so a building's own height is `TopHeight − BaseHeight`, rounded to
 *   0.1 m. A difference ≤ 0 or above 520 m (the tallest tower, ICC, is
 *   ≈ 484 m) is treated as missing and counted.
 * - Missing heights fall back to `Storeys × 3.1`, then to the median source
 *   height of the same block type, and are published as
 *   `heightSource: "fallback"`. `unknown` remains only when neither exists.
 * - Temporary Structures use their heights when present, else 3.0 m.
 * - Open-sided Structures (bus shelters, pavilions, canopies) are not
 *   building casters; they go to `opensided` for K3.
 * - Rings are repaired as the NYC normalizer repairs them (non-finite points
 *   dropped, duplicates removed, ring closed, < 1 m² rejected), but a ring is
 *   rejected as self-intersecting only on a proper crossing. NYC's
 *   tolerance-based test reads centimetre-scale LandsD edges as crossings.
 *
 * Towers on podiums are separate polygons, each standing on its own base. On a
 * slope a building's shadow falls on ground above or below that base; that
 * error is stated, not corrected, until K5.
 */

export const HK_BUILDINGS_DATASET_ID = "landsd_rcd_1637211194312_35158";
export const HK_BUILDINGS_URL = `https://portal.csdi.gov.hk/csdi-webpage/file-api?dataset_id=${HK_BUILDINGS_DATASET_ID}&format=geojson&layer_name=Building`;
export const HK_BUILDINGS_LICENSE = "CSDI / data.gov.hk terms of use (attribution required)";
export const HK_BUILDINGS_ATTRIBUTION = "Building data © Lands Department, HKSAR Government (CSDI)";

/** Above this, `Top − Base` is garbage, not a building. */
export const HK_MAX_HEIGHT_M = 520;
export const HK_STOREY_M = 3.1;
export const HK_TEMPORARY_FALLBACK_M = 3.0;

export type HkBlockType = "Tower" | "Podium" | "Temporary Structure" | "Open-sided Structure";
const BLOCK_TYPES = new Set<string>(["Tower", "Podium", "Temporary Structure", "Open-sided Structure"]);

type Ring = Array<[number, number]>;

export interface HkBuilding {
  hkId: number;
  csuid: string | null;
  block: HkBlockType;
  /** Source fields, retained for preparation evidence and K5. */
  baseHeightMpd: number | null;
  topHeightMpd: number | null;
  storeys: number | null;
  nameEn: string | null;
  nameTc: string | null;
  heightM: number | null;
  heightSource: "source" | "fallback" | "unknown";
  /** Polygons as [outer, ...holes], closed rings at 1e-7 degrees. */
  polygons: Ring[][];
}

export interface HkBuildingStats {
  features: number;
  buildings: number;
  opensided: number;
  byHeightSource: Histogram;
  byBlockType: Histogram;
  /** Records whose Top − Base was present but ≤ 0 or implausible. */
  invalidHeights: number;
  repairedRings: number;
  rejected: { reason: string; count: number }[];
  fallbackByType: Record<string, number | null>;
  maxHeightM: number;
}

export interface HkBuildingsResult {
  buildings: HkBuilding[];
  opensided: HkBuilding[];
  stats: HkBuildingStats;
}

type RejectKey = "no-building-id" | "inactive" | "unknown-block-type" | "no-geometry" | "invalid-rings";

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function rawPolygons(geometry: unknown): unknown[][] {
  const g = geometry as { type?: string; coordinates?: unknown } | null;
  if (!g || !Array.isArray(g.coordinates)) return [];
  if (g.type === "Polygon") return [g.coordinates as unknown[]];
  if (g.type === "MultiPolygon") return g.coordinates as unknown[][];
  return [];
}

const cross = (a: [number, number], b: [number, number], c: [number, number]) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Two non-adjacent edges strictly cross each other. Touching is not crossing. */
function crossesItself(ring: Ring): boolean {
  for (let i = 0; i < ring.length - 1; i += 1) {
    for (let j = i + 1; j < ring.length - 1; j += 1) {
      if (j === i + 1 || (i === 0 && j === ring.length - 2)) continue;
      const [a, b, c, d] = [ring[i], ring[i + 1], ring[j], ring[j + 1]];
      if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return true;
    }
  }
  return false;
}

/** A closed ring at 1e-7 degrees, or null when no caster survives. */
function repairRing(raw: Ring, repaired: { value: boolean }): Ring | null {
  const finite = raw.filter(
    ([lng, lat]) =>
      Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90,
  );
  const ring = dedupeAndClose(finite);
  repaired.value = repaired.value || ring.length !== raw.length;
  if (ring.length < 4 || ringArea(ring) < 1 || crossesItself(ring)) return null;
  return ring.map(([lng, lat]) => [Number(lng.toFixed(7)), Number(lat.toFixed(7))] as [number, number]);
}

function toPoints(raw: unknown): Ring {
  if (!Array.isArray(raw)) return [];
  return raw.map((point) =>
    Array.isArray(point) && num(point[0]) !== null && num(point[1]) !== null
      ? ([point[0], point[1]] as [number, number])
      : ([Number.NaN, Number.NaN] as [number, number]),
  );
}

/** A streaming normalizer: `add` every feature, then `finish` once. */
export function hkBuildingNormalizer() {
  const buildings: HkBuilding[] = [];
  const opensided: HkBuilding[] = [];
  const knownByType = new Map<string, number[]>();
  const rejected = new Map<RejectKey, number>();
  const bump = (key: RejectKey) => rejected.set(key, (rejected.get(key) ?? 0) + 1);
  let features = 0;
  let invalidHeights = 0;
  let repairedRings = 0;

  function add(feature: unknown): void {
    features += 1;
    const f = feature as { geometry?: unknown; properties?: Record<string, unknown> };
    const p = f.properties ?? {};
    const hkId = num(p.BuildingID);
    if (hkId === null) {
      bump("no-building-id");
      return;
    }
    if (p.Status !== "Active") {
      bump("inactive");
      return;
    }
    const block = str(p.BuildingBlockType);
    if (block === null || !BLOCK_TYPES.has(block)) {
      bump("unknown-block-type");
      return;
    }

    const sources = rawPolygons(f.geometry);
    if (sources.length === 0) {
      bump("no-geometry");
      return;
    }
    const repaired = { value: false };
    const polygons: Ring[][] = [];
    for (const source of sources) {
      if (!Array.isArray(source) || source.length === 0) continue;
      const outer = repairRing(toPoints(source[0]), repaired);
      if (!outer) continue;
      const holes = source
        .slice(1)
        .map((hole) => repairRing(toPoints(hole), repaired))
        .filter((hole): hole is Ring => hole !== null);
      polygons.push([outer, ...holes]);
    }
    if (polygons.length === 0) {
      bump("invalid-rings");
      return;
    }
    if (repaired.value) repairedRings += 1;

    const base = num(p.BaseHeight);
    const top = num(p.TopHeight);
    let heightM: number | null = null;
    if (base !== null && top !== null) {
      const difference = round1(top - base);
      if (difference > 0 && difference <= HK_MAX_HEIGHT_M) heightM = difference;
      else invalidHeights += 1;
    }
    if (heightM !== null) {
      const known = knownByType.get(block) ?? [];
      known.push(heightM);
      knownByType.set(block, known);
    }

    const record: HkBuilding = {
      hkId,
      csuid: str(p.BuildingCSUID),
      block: block as HkBlockType,
      baseHeightMpd: base,
      topHeightMpd: top,
      storeys: num(p.Storeys),
      nameEn: str(p.BuildingNameEN),
      nameTc: str(p.BuildingNameTC),
      heightM,
      heightSource: heightM !== null ? "source" : "unknown",
      polygons,
    };
    (block === "Open-sided Structure" ? opensided : buildings).push(record);
  }

  function finish(): HkBuildingsResult {
    const fallbackByType: Record<string, number | null> = {};
    for (const type of BLOCK_TYPES) {
      const known = [...(knownByType.get(type) ?? [])].sort((a, b) => a - b);
      fallbackByType[type] = known.length > 0 ? round1(median(known)) : null;
    }
    for (const building of buildings) {
      if (building.heightSource === "source") continue;
      let fallback: number | null;
      if (building.block === "Temporary Structure") fallback = HK_TEMPORARY_FALLBACK_M;
      else if (building.storeys !== null && building.storeys > 0)
        fallback = round1(building.storeys * HK_STOREY_M);
      else fallback = fallbackByType[building.block];
      if (fallback !== null) {
        building.heightM = fallback;
        building.heightSource = "fallback";
      }
    }
    // Stable identity order, so the same release always writes the same bytes.
    buildings.sort((a, b) => a.hkId - b.hkId);
    opensided.sort((a, b) => a.hkId - b.hkId);
    return {
      buildings,
      opensided,
      stats: {
        features,
        buildings: buildings.length,
        opensided: opensided.length,
        byHeightSource: histogram(buildings, (building) => building.heightSource),
        byBlockType: histogram(buildings, (building) => building.block),
        invalidHeights,
        repairedRings,
        rejected: [...rejected.entries()]
          .map(([reason, count]) => ({ reason, count }))
          .sort((a, b) => (a.reason < b.reason ? -1 : 1)),
        fallbackByType,
        maxHeightM: buildings.reduce((max, building) => Math.max(max, building.heightM ?? 0), 0),
      },
    };
  }

  return { add, finish };
}

export function normalizeHkBuildings(features: Iterable<unknown>): HkBuildingsResult {
  const normalizer = hkBuildingNormalizer();
  for (const feature of features) normalizer.add(feature);
  return normalizer.finish();
}

/**
 * Yields each element of the top-level `features` array of a GeoJSON
 * FeatureCollection without holding the document: 400 MB does not go through
 * one `JSON.parse`. Tracks string/escape state and brace depth character by
 * character, so formatting and chunk boundaries do not matter.
 */
export async function* featuresFromGeoJsonChunks(
  chunks: AsyncIterable<string | Buffer>,
): AsyncGenerator<unknown> {
  let inArray = false;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let parts: string[] = [];
  let start = -1;
  // The text between the root's opening brace and the features array, so the
  // key that opens it can be recognised.
  let head = "";

  for await (const chunk of chunks) {
    const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
    for (let i = 0; i < text.length; i += 1) {
      const c = text[i];
      if (inString) {
        if (!inArray) head += c;
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') inString = false;
        continue;
      }
      if (!inArray) {
        head += c;
        if (c === "[" && /"features"\s*:\s*\[$/.test(head)) inArray = true;
        else if (c === '"') inString = true;
        if (head.length > 4096) head = head.slice(-64);
        continue;
      }
      if (c === '"') {
        inString = true;
      } else if (c === "{") {
        if (depth === 0) start = i;
        depth += 1;
      } else if (c === "}") {
        depth -= 1;
        if (depth === 0) {
          parts.push(text.slice(start, i + 1));
          yield JSON.parse(parts.join(""));
          parts = [];
          start = -1;
        }
      } else if (c === "]" && depth === 0) {
        return;
      }
    }
    if (depth > 0) {
      parts.push(text.slice(start));
      start = 0;
    }
  }
  if (depth !== 0 || !inArray) throw new Error("GeoJSON ended inside the features array");
}

/** `…_v20261119_…` → `2026-11-19`: the served filename carries the release. */
export function releaseFromFilename(filename: string): string {
  const match = /_v(\d{4})(\d{2})(\d{2})_/.exec(filename);
  if (!match) throw new Error(`no release date in ${filename}`);
  return `${match[1]}-${match[2]}-${match[3]}`;
}

// ─── I/O: acquire and normalize (region hk) ─────────────────────────────────

export interface HkBuildingsReceipt {
  version: 1;
  id: "hk-landsd-buildings";
  url: string;
  filename: string;
  release: string;
  bytes: number;
  sha256: string;
  license: string;
  acquiredAt: string;
}

const RAW_DIRECTORY = ["raw", "hk", "buildings"];
const RECEIPT_FILE = "receipt.json";

function servedFilename(disposition: string | null): string {
  const match = /filename="?([^";]+)"?/.exec(disposition ?? "");
  if (!match) throw new Error("the LandsD download names no file");
  return match[1];
}

/**
 * Downloads the bulk GeoJSON into raw/hk/buildings/ and writes its receipt.
 * Idempotent: a local file with the served name and byte count is hashed and
 * receipted without downloading again.
 */
export async function acquireHkBuildings(): Promise<{ receipt: HkBuildingsReceipt; skipped: boolean }> {
  const directory = join(requireRoot(), ...RAW_DIRECTORY);
  await mkdir(directory, { recursive: true });
  const head = await fetch(HK_BUILDINGS_URL, { method: "HEAD", redirect: "follow" });
  if (!head.ok) throw new Error(`HEAD ${HK_BUILDINGS_URL}: ${head.status}`);
  const filename = servedFilename(head.headers.get("content-disposition"));
  const expectedBytes = Number(head.headers.get("content-length") ?? "0");
  const path = join(directory, filename);
  let skipped = false;
  try {
    skipped = expectedBytes > 0 && (await stat(path)).size === expectedBytes;
  } catch {
    skipped = false;
  }
  if (!skipped) {
    const response = await fetch(HK_BUILDINGS_URL, { redirect: "follow" });
    if (!response.ok) throw new Error(`GET ${HK_BUILDINGS_URL}: ${response.status}`);
    await writeFile(path, new Uint8Array(await response.arrayBuffer()));
  }
  const receipt: HkBuildingsReceipt = {
    version: 1,
    id: "hk-landsd-buildings",
    url: HK_BUILDINGS_URL,
    filename,
    release: releaseFromFilename(filename),
    bytes: (await stat(path)).size,
    sha256: await fileSha256(path),
    license: HK_BUILDINGS_LICENSE,
    acquiredAt: new Date().toISOString(),
  };
  if (expectedBytes > 0 && receipt.bytes !== expectedBytes)
    throw new Error(`downloaded ${receipt.bytes} bytes, server announced ${expectedBytes}`);
  await writeFile(join(directory, RECEIPT_FILE), `${JSON.stringify(receipt, null, 2)}\n`);
  return { receipt, skipped };
}

export async function readHkBuildingsReceipt(): Promise<HkBuildingsReceipt> {
  const receipt = JSON.parse(
    await readFile(join(requireRoot(), ...RAW_DIRECTORY, RECEIPT_FILE), "utf8"),
  ) as HkBuildingsReceipt;
  if (receipt.version !== 1 || receipt.id !== "hk-landsd-buildings" || !/^[a-f0-9]{64}$/.test(receipt.sha256))
    throw new Error("raw/hk/buildings/receipt.json is malformed");
  return receipt;
}

function toNdjson(records: HkBuilding[]): string {
  return records.length === 0 ? "" : `${records.map((record) => canonicalJson(record)).join("\n")}\n`;
}

export function hkBuildingsFromNdjson(text: string): HkBuilding[] {
  return text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as HkBuilding);
}

/**
 * Reads only the receipted local file (cache-only: no network), verifies its
 * digest, stream-parses it and writes work/hk/buildings.ndjson and
 * work/hk/opensided.ndjson.
 */
export async function normalizeHkBuildingsExecute() {
  const root = requireRoot();
  const receipt = await readHkBuildingsReceipt();
  const path = join(root, ...RAW_DIRECTORY, receipt.filename);
  if ((await fileSha256(path)) !== receipt.sha256)
    throw new Error(`${receipt.filename} no longer matches its receipt`);
  const normalizer = hkBuildingNormalizer();
  for await (const feature of featuresFromGeoJsonChunks(
    createReadStream(path, { highWaterMark: 1 << 20 }),
  ))
    normalizer.add(feature);
  const { buildings, opensided, stats } = normalizer.finish();
  const work = join(root, "work", "hk");
  await mkdir(work, { recursive: true });
  await writeFile(join(work, "buildings.ndjson"), toNdjson(buildings));
  await writeFile(join(work, "opensided.ndjson"), toNdjson(opensided));
  const directoryListing = await readdir(work);
  return {
    receipt: { filename: receipt.filename, release: receipt.release, sha256: receipt.sha256 },
    stats,
    written: directoryListing.filter((name) => name.endsWith(".ndjson")).map((name) => join(work, name)),
  };
}

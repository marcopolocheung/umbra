/**
 * Which map source the buildings come from (Track K, K1).
 *
 * Everywhere but Hong Kong it is MapTiler's `maptiler_planet` / `building`
 * layer, as it always was. In Hong Kong it is `hk_buildings`: LandsD
 * footprints with real heights (`TopHeight − BaseHeight`), published as vector
 * tiles by `server/navigation-prep` (`tiles --region hk`). OSM, and so
 * MapTiler, has a height for few HK buildings; an untagged tower falls to the
 * 3.1 m default.
 *
 * Both layers are named `building` and carry `render_height`, so the shadow
 * renderer, the tile prism provider and the building snapper read either one
 * with the same code. They only need to agree on the source id, which is what
 * this module decides, and they all decide it from the map itself: the
 * `hk_buildings` source exists only once `MapView` has loaded its pointer.
 *
 * Heights are each building's own height on its own base. On a slope its
 * shadow falls on ground above or below that base, and that error (tens of
 * metres at Mid-Levels) is not corrected until K5.
 */

import { getOrFetch, navigationApiBase, sha256Hex } from "../navigationData/remoteNavigation";
import { cityAt, type CityId } from "./registry";

export interface BuildingSource {
  sourceId: "maptiler_planet" | "hk_buildings";
  sourceLayer: "building";
}

export const MAPTILER_BUILDINGS: BuildingSource = { sourceId: "maptiler_planet", sourceLayer: "building" };
export const HK_BUILDINGS: BuildingSource = { sourceId: "hk_buildings", sourceLayer: "building" };

export function buildingSourceFor(city: CityId | null): BuildingSource {
  return city === "hk" ? HK_BUILDINGS : MAPTILER_BUILDINGS;
}

/**
 * The slice of a MapLibre map these helpers read. `getCenter` and `getSource`
 * are optional so the older test doubles, which have neither, read MapTiler.
 */
export interface BuildingSourceMap {
  getCenter?(): { lng: number; lat: number };
  getSource?(id: string): unknown;
  querySourceFeatures(sourceId: string, params: { sourceLayer: string }): any[];
}

function hasSource(map: Pick<BuildingSourceMap, "getSource">, id: string): boolean {
  return typeof map.getSource === "function" && Boolean(map.getSource(id));
}

/** LandsD when the map carries it and is centred in Hong Kong; MapTiler otherwise. */
export function activeBuildingSource(map: Pick<BuildingSourceMap, "getCenter" | "getSource"> | null): BuildingSource {
  if (!map?.getCenter || !hasSource(map, HK_BUILDINGS.sourceId)) return MAPTILER_BUILDINGS;
  const { lng, lat } = map.getCenter();
  return buildingSourceFor(cityAt(lng, lat));
}

/**
 * The building features loaded for `source`, and which source answered. An HK
 * request whose tiles have not arrived (or that has no coverage here) falls
 * back to MapTiler, so the map never shadows nothing while LandsD loads.
 */
export function queryBuildingFeatures<M extends BuildingSourceMap>(
  map: M,
  source: BuildingSource = activeBuildingSource(map),
): { sourceId: BuildingSource["sourceId"]; features: ReturnType<M["querySourceFeatures"]> } {
  if (source.sourceId === HK_BUILDINGS.sourceId && hasSource(map, HK_BUILDINGS.sourceId)) {
    const features = map.querySourceFeatures(HK_BUILDINGS.sourceId, { sourceLayer: HK_BUILDINGS.sourceLayer });
    if (features.length > 0) return { sourceId: HK_BUILDINGS.sourceId, features: features as ReturnType<M["querySourceFeatures"]> };
  }
  return {
    sourceId: MAPTILER_BUILDINGS.sourceId,
    features: map.querySourceFeatures(MAPTILER_BUILDINGS.sourceId, {
      sourceLayer: MAPTILER_BUILDINGS.sourceLayer,
    }) as ReturnType<M["querySourceFeatures"]>,
  };
}

// ─── The published tile set ─────────────────────────────────────────────────

/** What `MapView` needs to add the `hk_buildings` vector source. */
export interface HkBuildingsTileSource {
  generation: string;
  /** `{z}/{x}/{y}` template. */
  tiles: string;
  minzoom: number;
  maxzoom: number;
  /** `[west, south, east, north]`: MapLibre requests no tile outside it. */
  bounds: [number, number, number, number];
  attribution: string;
}

const GENERATION = /^hk-bld-\d{4}-\d{2}-\d{2}-[a-f0-9]{12}$/;
/** The pointer is a few hundred bytes and the manifest a few kilobytes; much more is not them. */
const MAX_POINTER_BYTES = 8_192;
const MAX_MANIFEST_BYTES = 65_536;

interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

function isBounds(value: unknown): value is Bounds {
  const b = value as Bounds | null;
  return (
    !!b &&
    [b.south, b.west, b.north, b.east].every((n) => typeof n === "number" && Number.isFinite(n)) &&
    b.south < b.north &&
    b.west < b.east
  );
}

async function fetchBytes(fetchFn: typeof fetch, url: string, cache: RequestCache, limit: number, label: string) {
  const response = await fetchFn(url, { headers: { Accept: "application/json" }, cache });
  if (!response.ok) throw new Error(`HK buildings ${label} request failed (${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > limit) throw new Error(`HK buildings ${label} exceeds its budget`);
  return bytes;
}

function decode(bytes: Uint8Array, label: string): Record<string, unknown> {
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // fall through
  }
  throw new Error(`HK buildings ${label} is not a JSON object`);
}

/**
 * Reads `tiles/hk-buildings/current.json`, then the manifest it names, and
 * verifies the manifest's bytes against the pointer's digest before trusting
 * anything in it. `null` when `VITE_NAVIGATION_BASE` is not configured: the
 * feature is off and Hong Kong keeps MapTiler's buildings, with no request.
 */
export async function loadHkBuildingsPointer(options?: { fetchFn?: typeof fetch }): Promise<HkBuildingsTileSource | null> {
  const base = navigationApiBase();
  if (!base) return null;
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const pointerUrl = `${base}/tiles/hk-buildings/current.json`;
  return getOrFetch(pointerUrl, async () => {
    const pointer = decode(await fetchBytes(fetchFn, pointerUrl, "default", MAX_POINTER_BYTES, "pointer"), "pointer");
    const generation = pointer.generation;
    if (
      pointer.version !== 1 ||
      pointer.dataset !== "hk-buildings" ||
      typeof generation !== "string" ||
      !GENERATION.test(generation) ||
      pointer.manifestPath !== `tiles/hk-buildings/${generation}/manifest.json` ||
      typeof pointer.manifestSha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(pointer.manifestSha256)
    )
      throw new Error("HK buildings pointer is malformed");

    const bytes = await fetchBytes(fetchFn, `${base}/${pointer.manifestPath}`, "force-cache", MAX_MANIFEST_BYTES, "manifest");
    if ((await sha256Hex(bytes)) !== pointer.manifestSha256) throw new Error("HK buildings manifest hash mismatch");
    const manifest = decode(bytes, "manifest");
    const { minzoom, maxzoom, bounds, attribution } = manifest;
    if (
      manifest.version !== 1 ||
      manifest.generation !== generation ||
      manifest.layer !== "building" ||
      typeof minzoom !== "number" ||
      typeof maxzoom !== "number" ||
      minzoom > maxzoom ||
      !isBounds(bounds) ||
      typeof attribution !== "string"
    )
      throw new Error("HK buildings manifest is malformed");

    return {
      generation,
      tiles: `${base}/tiles/hk-buildings/${generation}/{z}/{x}/{y}.pbf`,
      minzoom,
      maxzoom,
      bounds: [bounds.west, bounds.south, bounds.east, bounds.north],
      attribution,
    };
  });
}

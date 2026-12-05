import { afterEach, describe, expect, it, vi } from "vitest";
import {
  activeBuildingSource,
  buildingSourceFor,
  HK_BUILDINGS,
  loadHkBuildingsPointer,
  MAPTILER_BUILDINGS,
  queryBuildingFeatures,
} from "../buildingSource";
import { sha256Hex } from "../../navigationData/remoteNavigation";

const CENTRAL = { lng: 114.1597, lat: 22.2809 };
const MIDTOWN = { lng: -73.9855, lat: 40.758 };

function fakeMap(opts: {
  center: { lng: number; lat: number };
  hkSource?: boolean;
  hkFeatures?: unknown[];
  mapTilerFeatures?: unknown[];
}) {
  const queried: string[] = [];
  return {
    queried,
    getCenter: () => opts.center,
    getSource: (id: string) => (id === "hk_buildings" && opts.hkSource ? {} : id === "maptiler_planet" ? {} : undefined),
    querySourceFeatures: (id: string, params: { sourceLayer: string }) => {
      queried.push(`${id}/${params.sourceLayer}`);
      return (id === "hk_buildings" ? opts.hkFeatures : opts.mapTilerFeatures) ?? [];
    },
  };
}

describe("buildingSourceFor", () => {
  it("names the LandsD source in Hong Kong and MapTiler everywhere else", () => {
    expect(buildingSourceFor("hk")).toEqual({ sourceId: "hk_buildings", sourceLayer: "building" });
    expect(buildingSourceFor("nyc")).toEqual({ sourceId: "maptiler_planet", sourceLayer: "building" });
    expect(buildingSourceFor(null)).toEqual({ sourceId: "maptiler_planet", sourceLayer: "building" });
  });
});

describe("activeBuildingSource", () => {
  it("is LandsD only when the map carries the source and is centred in Hong Kong", () => {
    expect(activeBuildingSource(fakeMap({ center: CENTRAL, hkSource: true }))).toEqual(HK_BUILDINGS);
    expect(activeBuildingSource(fakeMap({ center: CENTRAL }))).toEqual(MAPTILER_BUILDINGS);
    expect(activeBuildingSource(fakeMap({ center: MIDTOWN, hkSource: true }))).toEqual(MAPTILER_BUILDINGS);
  });

  it("is MapTiler for a map that cannot be asked (test doubles, no getSource)", () => {
    expect(activeBuildingSource({ getCenter: () => CENTRAL })).toEqual(MAPTILER_BUILDINGS);
    expect(activeBuildingSource(null)).toEqual(MAPTILER_BUILDINGS);
  });
});

describe("queryBuildingFeatures", () => {
  it("reads the LandsD layer when it has features", () => {
    const map = fakeMap({ center: CENTRAL, hkSource: true, hkFeatures: [{ id: "hk" }], mapTilerFeatures: [{ id: "mt" }] });
    expect(queryBuildingFeatures(map, HK_BUILDINGS)).toEqual({ sourceId: "hk_buildings", features: [{ id: "hk" }] });
    expect(map.queried).toEqual(["hk_buildings/building"]);
  });

  it("falls back to MapTiler before LandsD tiles arrive, so it never answers with nothing", () => {
    const map = fakeMap({ center: CENTRAL, hkSource: true, hkFeatures: [], mapTilerFeatures: [{ id: "mt" }] });
    expect(queryBuildingFeatures(map, HK_BUILDINGS)).toEqual({ sourceId: "maptiler_planet", features: [{ id: "mt" }] });
  });

  it("never asks the map for a source it does not have", () => {
    const map = fakeMap({ center: CENTRAL, mapTilerFeatures: [{ id: "mt" }] });
    expect(queryBuildingFeatures(map, HK_BUILDINGS).sourceId).toBe("maptiler_planet");
    expect(map.queried).toEqual(["maptiler_planet/building"]);
  });

  it("defaults to the map's active source", () => {
    const map = fakeMap({ center: MIDTOWN, hkSource: true, mapTilerFeatures: [{ id: "mt" }] });
    expect(queryBuildingFeatures(map).sourceId).toBe("maptiler_planet");
    expect(map.queried).toEqual(["maptiler_planet/building"]);
  });
});

describe("loadHkBuildingsPointer", () => {
  const generation = "hk-bld-2026-11-19-89b60a951527";
  const bounds = { south: 22.1568, west: 113.8408, north: 22.5614, east: 114.4369 };
  const manifestText = JSON.stringify({
    version: 1,
    dataset: "hk-buildings",
    generation,
    attribution: "Building data © Lands Department, HKSAR Government (CSDI)",
    layer: "building",
    minzoom: 13,
    maxzoom: 16,
    bounds,
  });

  async function serve(manifest = manifestText, pointerOverrides: Record<string, unknown> = {}) {
    const pointer = {
      version: 1,
      dataset: "hk-buildings",
      generation,
      manifestPath: `tiles/hk-buildings/${generation}/manifest.json`,
      manifestSha256: await sha256Hex(new TextEncoder().encode(manifestText)),
      minzoom: 13,
      maxzoom: 16,
      bounds,
      ...pointerOverrides,
    };
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url);
      const body = url.endsWith("current.json") ? JSON.stringify(pointer) : manifest;
      return new Response(body, { status: 200 });
    }) as unknown as typeof fetch;
    return { fetchFn, urls };
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is off, with no request, when the navigation base is not configured", async () => {
    vi.stubEnv("VITE_NAVIGATION_BASE", "");
    const { fetchFn, urls } = await serve();
    expect(await loadHkBuildingsPointer({ fetchFn })).toBeNull();
    expect(urls).toEqual([]);
  });

  it("verifies the manifest against the pointer and returns the tile source", async () => {
    vi.stubEnv("VITE_NAVIGATION_BASE", "https://nav.test");
    const { fetchFn, urls } = await serve();
    expect(await loadHkBuildingsPointer({ fetchFn })).toEqual({
      generation,
      tiles: `https://nav.test/tiles/hk-buildings/${generation}/{z}/{x}/{y}.pbf`,
      minzoom: 13,
      maxzoom: 16,
      bounds: [113.8408, 22.1568, 114.4369, 22.5614],
      attribution: "Building data © Lands Department, HKSAR Government (CSDI)",
    });
    expect(urls).toEqual([
      "https://nav.test/tiles/hk-buildings/current.json",
      `https://nav.test/tiles/hk-buildings/${generation}/manifest.json`,
    ]);
  });

  it("rejects a manifest whose bytes do not match the pointer", async () => {
    vi.stubEnv("VITE_NAVIGATION_BASE", "https://nav.test");
    const { fetchFn } = await serve(manifestText.replace("CSDI", "XXXX"));
    await expect(loadHkBuildingsPointer({ fetchFn })).rejects.toThrow(/hash mismatch/);
  });

  it("rejects a pointer that steers outside its generation", async () => {
    vi.stubEnv("VITE_NAVIGATION_BASE", "https://nav.test");
    const { fetchFn } = await serve(manifestText, { manifestPath: "navigation/nyc/current.json" });
    await expect(loadHkBuildingsPointer({ fetchFn })).rejects.toThrow(/pointer/);
  });
});

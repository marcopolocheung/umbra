/**
 * The renderer reads buildings from whichever source it is told to (Track K,
 * K1): LandsD's `hk_buildings` in Hong Kong once `MapView` has added it,
 * MapTiler everywhere else and until LandsD tiles arrive.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("../../../workers/sunPosition.worker?worker", () => ({
  default: class {
    onmessage: ((e: MessageEvent) => void) | null = null;
    postMessage() {}
    terminate() {}
  },
}));

const { LocalShadowAdapter } = await import("../LocalShadowAdapter");
const { HK_BUILDINGS, MAPTILER_BUILDINGS } = await import("../../city/buildingSource");

const LAT = 22.2809;
const LNG = 114.1597;
const d = 20 / 111_320;
const tower = (heightM: number) => ({
  properties: { render_height: heightM },
  geometry: {
    type: "Polygon",
    coordinates: [[[LNG, LAT], [LNG + d, LAT], [LNG + d, LAT + d], [LNG, LAT + d], [LNG, LAT]]],
  },
});

function adapterOn(sources: Record<string, unknown[]>) {
  const layer = new LocalShadowAdapter({ date: new Date("2026-12-21T07:00:00Z") });
  const queried: string[] = [];
  const loaded: string[] = [];
  const map = {
    getCenter: () => ({ lat: LAT, lng: LNG }),
    getBounds: () => ({ getWest: () => LNG - 0.01, getSouth: () => LAT - 0.01, getEast: () => LNG + 0.01, getNorth: () => LAT + 0.01 }),
    getZoom: () => 16,
    getSource: (id: string) => (id in sources ? {} : undefined),
    isSourceLoaded: (id: string) => {
      loaded.push(id);
      return true;
    },
    querySourceFeatures: (id: string, params: { sourceLayer: string }) => {
      queried.push(`${id}/${params.sourceLayer}`);
      return sources[id] ?? [];
    },
    triggerRepaint: () => {},
  };
  (layer as any).map = map;
  const build = () => (layer as any).buildBuildingGeometryCache() as { maxH: number };
  return { layer, queried, loaded, build };
}

describe("LocalShadowAdapter building source", () => {
  it("reads MapTiler by default, as it always did", () => {
    const { queried, build } = adapterOn({ maptiler_planet: [tower(3.1)], hk_buildings: [tower(181.8)] });
    expect(build().maxH).toBe(3.1);
    expect(queried).toEqual(["maptiler_planet/building"]);
  });

  it("reads hk_buildings once given the HK descriptor", () => {
    const { layer, queried, build } = adapterOn({ maptiler_planet: [tower(3.1)], hk_buildings: [tower(181.8)] });
    layer.setBuildingSource(HK_BUILDINGS);
    expect(build().maxH).toBe(181.8);
    expect(queried).toEqual(["hk_buildings/building"]);
  });

  it("falls back to MapTiler while hk_buildings has no tiles, and never renders nothing", () => {
    const { layer, build } = adapterOn({ maptiler_planet: [tower(3.1)], hk_buildings: [] });
    layer.setBuildingSource(HK_BUILDINGS);
    expect(build().maxH).toBe(3.1);
  });

  it("drops the cache when the source changes, so the next frame rebuilds from it", () => {
    const { layer } = adapterOn({ maptiler_planet: [tower(3.1)] });
    (layer as any).buildingCache = { stale: true };
    layer.setBuildingSource(MAPTILER_BUILDINGS);
    expect((layer as any).buildingCache).toEqual({ stale: true });
    layer.setBuildingSource(HK_BUILDINGS);
    expect((layer as any).buildingCache).toBeNull();
  });

  it("asks only sources the map has whether they are loaded", () => {
    const { layer, loaded } = adapterOn({ maptiler_planet: [tower(3.1)] });
    layer.setBuildingSource(HK_BUILDINGS);
    (layer as any).invalidateIfStale();
    expect(loaded).not.toContain("hk_buildings");
  });
});

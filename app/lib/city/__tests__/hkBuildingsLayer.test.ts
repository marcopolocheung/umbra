import { describe, expect, it, vi } from "vitest";
import { HK_BUILDINGS, MAPTILER_BUILDINGS, type HkBuildingsTileSource } from "../buildingSource";
import { attachHkBuildings, HK_BUILDINGS_FILL_LAYER_ID } from "../hkBuildingsLayer";

const CENTRAL = { lng: 114.1597, lat: 22.2809 };
const MIDTOWN = { lng: -73.9855, lat: 40.758 };

const tileSource: HkBuildingsTileSource = {
  generation: "hk-bld-2026-11-19-89b60a951527",
  tiles: "https://nav.test/tiles/hk-buildings/hk-bld-2026-11-19-89b60a951527/{z}/{x}/{y}.pbf",
  minzoom: 13,
  maxzoom: 16,
  bounds: [113.8408, 22.1568, 114.4369, 22.5614],
  attribution: "Building data © Lands Department, HKSAR Government (CSDI)",
};

function fakeMap(center: { lng: number; lat: number }) {
  const handlers = new Map<string, Set<() => void>>();
  const sources = new Map<string, unknown>();
  const layers: Array<{ spec: Record<string, unknown>; beforeId?: string }> = [];
  const map = {
    center,
    sources,
    layers,
    getCenter: () => map.center,
    getSource: (id: string) => sources.get(id),
    addSource: (id: string, spec: unknown) => sources.set(id, spec),
    removeSource: (id: string) => sources.delete(id),
    // The shadow layer the fill goes beneath is part of the style already.
    getLayer: (id: string) => (id === "shadow" ? { id } : layers.find((layer) => layer.spec.id === id)?.spec),
    addLayer: (spec: object, beforeId?: string) => layers.push({ spec: spec as Record<string, unknown>, beforeId }),
    removeLayer: (id: string) => layers.splice(layers.findIndex((layer) => layer.spec.id === id), 1),
    on: (event: string, handler: () => void) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(handler);
    },
    off: (event: string, handler: () => void) => handlers.get(event)?.delete(handler),
    moveTo(next: { lng: number; lat: number }) {
      map.center = next;
      for (const handler of handlers.get("moveend") ?? []) handler();
    },
    listeners: (event: string) => handlers.get(event)?.size ?? 0,
  };
  return map;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("attachHkBuildings", () => {
  it("never loads anything outside Hong Kong", async () => {
    const map = fakeMap(MIDTOWN);
    const load = vi.fn(async () => tileSource);
    const onSource = vi.fn();
    attachHkBuildings(map, { belowLayerId: "shadow", load, onSource });
    map.moveTo({ lng: -74, lat: 40.7 });
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(map.sources.size).toBe(0);
    expect(onSource).toHaveBeenLastCalledWith(MAPTILER_BUILDINGS);
  });

  it("in Hong Kong, adds the LandsD source and an invisible layer that makes MapLibre fetch it", async () => {
    const map = fakeMap(MIDTOWN);
    const load = vi.fn(async () => tileSource);
    const onSource = vi.fn();
    attachHkBuildings(map, { belowLayerId: "shadow", load, onSource });
    map.moveTo(CENTRAL);
    await settle();

    expect(map.sources.get("hk_buildings")).toEqual({
      type: "vector",
      tiles: [tileSource.tiles],
      minzoom: 13,
      maxzoom: 16,
      bounds: tileSource.bounds,
      attribution: tileSource.attribution,
    });
    // MapLibre requests tiles only for sources some layer uses.
    expect(map.layers).toEqual([
      {
        spec: {
          id: HK_BUILDINGS_FILL_LAYER_ID,
          type: "fill",
          source: "hk_buildings",
          "source-layer": "building",
          minzoom: 13,
          paint: { "fill-opacity": 0 },
        },
        beforeId: "shadow",
      },
    ]);
    expect(onSource).toHaveBeenLastCalledWith(HK_BUILDINGS);
  });

  it("loads the pointer once, and hands back MapTiler on leaving Hong Kong", async () => {
    const map = fakeMap(CENTRAL);
    const load = vi.fn(async () => tileSource);
    const onSource = vi.fn();
    attachHkBuildings(map, { belowLayerId: "shadow", load, onSource });
    await settle();
    map.moveTo({ lng: 114.17, lat: 22.3 });
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    map.moveTo(MIDTOWN);
    expect(onSource).toHaveBeenLastCalledWith(MAPTILER_BUILDINGS);
    map.moveTo(CENTRAL);
    expect(onSource).toHaveBeenLastCalledWith(HK_BUILDINGS);
  });

  it("keeps MapTiler when the dataset is off or its pointer fails", async () => {
    for (const load of [vi.fn(async () => null), vi.fn(async () => Promise.reject(new Error("503")))]) {
      const map = fakeMap(CENTRAL);
      const onSource = vi.fn();
      attachHkBuildings(map, { belowLayerId: "shadow", load, onSource });
      await settle();
      expect(map.sources.size).toBe(0);
      expect(onSource).toHaveBeenLastCalledWith(MAPTILER_BUILDINGS);
      expect(onSource).not.toHaveBeenCalledWith(HK_BUILDINGS);
    }
  });

  it("remove() unwires the listener and takes the layer and source away", async () => {
    const map = fakeMap(CENTRAL);
    const handle = attachHkBuildings(map, { belowLayerId: "shadow", load: async () => tileSource, onSource: () => {} });
    await settle();
    handle.remove();
    expect(map.listeners("moveend")).toBe(0);
    expect(map.layers).toEqual([]);
    expect(map.sources.size).toBe(0);
  });

  it("adds nothing if removed before the pointer arrives", async () => {
    const map = fakeMap(CENTRAL);
    const handle = attachHkBuildings(map, { belowLayerId: "shadow", load: async () => tileSource, onSource: () => {} });
    handle.remove();
    await settle();
    expect(map.sources.size).toBe(0);
  });
});

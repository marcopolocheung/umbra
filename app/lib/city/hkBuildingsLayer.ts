/**
 * Puts LandsD's Hong Kong building tiles on the map (Track K, K1).
 *
 * The first time the camera settles in Hong Kong it loads the published
 * pointer, adds the `hk_buildings` vector source and one invisible fill on it.
 * The fill is the point: MapLibre fetches tiles only for sources some layer
 * uses, and the shadow renderer reads them through `querySourceFeatures`. It
 * draws nothing (`fill-opacity: 0`), so no colour reaches the canvas and the
 * shadow-pixel predicate (invariant #5) is not engaged. The source's `bounds`
 * keep tile requests inside the territory.
 *
 * After every settle it reports which building source is active, so the
 * renderer switches to LandsD in Hong Kong and back to MapTiler elsewhere. A
 * dataset that is not configured, or a pointer that fails, leaves MapTiler.
 */

import type * as maplibregl from "maplibre-gl";
import { activeBuildingSource, HK_BUILDINGS, loadHkBuildingsPointer, type BuildingSource, type HkBuildingsTileSource } from "./buildingSource";
import { cityAt } from "./registry";

export const HK_BUILDINGS_FILL_LAYER_ID = "hk-buildings-fetch";

/** The slice of `maplibregl.Map` this needs; `Map` satisfies it structurally. */
export interface HkBuildingsMap {
  getCenter(): { lng: number; lat: number };
  getSource(id: string): unknown;
  addSource(id: string, source: maplibregl.SourceSpecification): unknown;
  removeSource(id: string): unknown;
  getLayer(id: string): unknown;
  addLayer(layer: maplibregl.LayerSpecification, beforeId?: string): unknown;
  removeLayer(id: string): unknown;
  on(type: "moveend", listener: () => void): unknown;
  off(type: "moveend", listener: () => void): unknown;
}

export interface HkBuildingsHandle {
  remove(): void;
}

export function attachHkBuildings(
  m: HkBuildingsMap,
  options: {
    /** The invisible fill goes beneath this layer (the shadow layer). */
    belowLayerId: string;
    onSource: (source: BuildingSource) => void;
    load?: () => Promise<HkBuildingsTileSource | null>;
  },
): HkBuildingsHandle {
  const load = options.load ?? (() => loadHkBuildingsPointer());
  let attempted = false;
  let removed = false;

  const report = () => options.onSource(activeBuildingSource(m));

  const add = (source: HkBuildingsTileSource) => {
    if (removed || m.getSource(HK_BUILDINGS.sourceId)) return;
    m.addSource(HK_BUILDINGS.sourceId, {
      type: "vector",
      tiles: [source.tiles],
      minzoom: source.minzoom,
      maxzoom: source.maxzoom,
      bounds: source.bounds,
      attribution: source.attribution,
    });
    m.addLayer(
      {
        id: HK_BUILDINGS_FILL_LAYER_ID,
        type: "fill",
        source: HK_BUILDINGS.sourceId,
        "source-layer": HK_BUILDINGS.sourceLayer,
        minzoom: source.minzoom,
        paint: { "fill-opacity": 0 },
      },
      m.getLayer(options.belowLayerId) ? options.belowLayerId : undefined,
    );
    report();
  };

  const onMoveEnd = () => {
    const { lng, lat } = m.getCenter();
    if (!attempted && cityAt(lng, lat) === "hk") {
      attempted = true;
      load().then(
        (source) => {
          if (source) add(source);
        },
        () => {
          // The dataset is optional: Hong Kong keeps MapTiler's buildings.
        },
      );
    }
    report();
  };

  m.on("moveend", onMoveEnd);
  onMoveEnd();

  return {
    remove() {
      removed = true;
      m.off("moveend", onMoveEnd);
      if (m.getLayer(HK_BUILDINGS_FILL_LAYER_ID)) m.removeLayer(HK_BUILDINGS_FILL_LAYER_ID);
      if (m.getSource(HK_BUILDINGS.sourceId)) m.removeSource(HK_BUILDINGS.sourceId);
    },
  };
}

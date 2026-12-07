import type { ReelDataset, ReelTerritories } from "./types";

let pending: Promise<ReelDataset> | null = null;

/**
 * The Hong Kong reel places, fetched as their own chunk on first use so the
 * ~120 KB dataset never weighs on the entry bundle. One request per session.
 */
export function loadReelPlaces(): Promise<ReelDataset> {
  pending ??= import("./data/hk-places.json").then((m) => m.default as unknown as ReelDataset).catch((error) => {
    pending = null; // a failed chunk load can be retried
    throw error;
  });
  return pending;
}

let territories: Promise<ReelTerritories> | null = null;

/**
 * The four territories' land outlines (M6), their own ~20 KB gzipped chunk,
 * fetched only once the layer is drawn zoomed out. One request per session.
 */
export function loadReelTerritories(): Promise<ReelTerritories> {
  territories ??= import("./data/hk-territories.json").then((m) => m.default as unknown as ReelTerritories).catch((error) => {
    territories = null;
    throw error;
  });
  return territories;
}


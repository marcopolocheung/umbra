import type { ReelDataset } from "./types";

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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Overpass is the network fallback; stand it in with a recognisable graph so the
// test can tell which source answered.
const overpassGraph = { stations: new Map(), lines: new Map(), lineModes: new Map(), source: "overpass" };
vi.mock("../../trainGraph", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../trainGraph")>()),
  fetchTrainGraph: vi.fn(async () => overpassGraph),
}));

import { fetchTrainGraph } from "../../trainGraph";
import { clearTransitCache } from "../remoteTransit";
import { fetchBestTrainGraph } from "../trainGraphSource";

const base = "https://transit.test";

/** Every published-dataset request 404s: only which URLs get asked matters here. */
function stubTransitFetch(): string[] {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(url);
      return { ok: false, status: 404 };
    }),
  );
  return calls;
}

beforeEach(() => {
  clearTransitCache();
  vi.stubEnv("VITE_TRANSIT_BASE", base);
  vi.mocked(fetchTrainGraph).mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("fetchBestTrainGraph", () => {
  it("asks no published dataset about a city that has none", async () => {
    const calls = stubTransitFetch();
    // Tokyo: no city in the registry, so not even the NYC pointer is fetched.
    const graph = await fetchBestTrainGraph(35.65, 139.68, 35.7, 139.78);
    expect(calls).toEqual([]);
    expect(graph).toBe(overpassGraph);
  });

  it("asks Hong Kong's pointer about a Hong Kong bbox, then falls back", async () => {
    const calls = stubTransitFetch();
    const graph = await fetchBestTrainGraph(22.27, 114.15, 22.29, 114.17);
    expect(calls).toEqual([`${base}/transit/hk/current.json`]);
    expect(graph).toBe(overpassGraph);
  });

  it("asks New York's pointer about a New York bbox", async () => {
    const calls = stubTransitFetch();
    await fetchBestTrainGraph(40.74, -74.0, 40.78, -73.96);
    expect(calls).toEqual([`${base}/transit/nyc/current.json`]);
  });
});

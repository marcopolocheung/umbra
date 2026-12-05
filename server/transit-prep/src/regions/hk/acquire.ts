/**
 * `acquire --region hk`: the network step for Hong Kong. Downloads the pinned
 * sources into `raw/hk/` and runs the one-off planner crawl into
 * `raw/hk/planner/`, writing a receipt for every byte. `build` reads only these
 * files.
 *
 * The crawl is the polite one TRACK_T.md § Rules 3 allows: at most one request
 * per `PLANNER_MIN_INTERVAL_MS`, never more than `PLANNER_MAX_REQUESTS`, and a
 * query already in the cache is never asked again.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { json, requireRoot, sha256, writeJson } from "../../util";
import { mtrVariants, parseMtrLines, type Variant } from "./lines";
import { crawlVariant, type PlannerFetch, type PlannerResponse } from "./planner";
import { HK_SOURCES, PLANNER_MAX_REQUESTS, PLANNER_MIN_INTERVAL_MS, plannerUrl } from "./sources";

const USER_AGENT = "Umbra/1.0 (+https://shademapnav.vercel.app)";

export const hkRawDir = (): string => join(requireRoot(), "raw", "hk");
const plannerDir = (): string => join(hkRawDir(), "planner");
const plannerFile = (origin: number, destination: number): string => join(plannerDir(), `${origin}-${destination}.json`);

export interface HkSourceReceipt {
  id: string;
  url: string;
  file: string;
  licence: string;
  bytes: number;
  sha256: string;
  lastModified: string;
  fetchedAt: string;
}

export interface PlannerReceipt {
  origin: number;
  destination: number;
  url: string;
  bytes: number;
  sha256: string;
  fetchedAt: string;
}

export interface HkReceipts {
  version: 1;
  sources: HkSourceReceipt[];
  planner: PlannerReceipt[];
}

export const hkReceiptsPath = (): string => join(hkRawDir(), "receipts.json");

export async function readHkReceipts(): Promise<HkReceipts> {
  return json<HkReceipts>(hkReceiptsPath());
}

/** Reads a cached planner answer; throws when the crawl never asked it. */
export const cachedPlanner: PlannerFetch = async (origin, destination) => {
  try {
    return JSON.parse(await readFile(plannerFile(origin, destination), "utf8")) as PlannerResponse;
  } catch {
    throw new Error(`planner ${origin}→${destination} is not cached (run acquire -- --region hk)`);
  }
};

/**
 * Interchange queries: for every station two heavy-rail lines share, one trip
 * from a nearby station on the first line to one on the second, so the
 * fastest answer changes there. Stations already on the other line are
 * skipped, since a trip from them need not change at all, and a pair already
 * asked for another station is not asked twice. Each pair is asked both ways:
 * the hop into a terminus such as Disneyland is only ever ridden after a change. Main variants only
 * (`UT`): a branch shares its trunk's stations.
 */
export function interchangeQueries(variants: Variant[]): { origin: number; destination: number; station: string }[] {
  const main = variants.filter((variant) => variant.variant === "UT");
  const linesAt = new Map<string, Set<string>>();
  for (const variant of variants) {
    for (const station of variant.stations) {
      const lines = linesAt.get(station.code) ?? new Set<string>();
      lines.add(variant.route);
      linesAt.set(station.code, lines);
    }
  }
  const neighbour = (line: string, code: string, avoid: string): number | undefined => {
    const stations = main.find((variant) => variant.route === line)?.stations ?? [];
    const index = stations.findIndex((station) => station.code === code);
    if (index < 0) return undefined;
    // Nearest first, out to three stations: at Mong Kok both neighbours on
    // either line are themselves Tsuen Wan/Kwun Tong interchanges.
    for (let step = 1; step <= 3; step += 1) {
      for (const candidate of [stations[index - step], stations[index + step]]) {
        if (candidate && !linesAt.get(candidate.code)?.has(avoid)) return candidate.id;
      }
    }
    return undefined;
  };
  const queries: { origin: number; destination: number; station: string }[] = [];
  for (const [code, lines] of [...linesAt].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const sorted = [...lines].sort();
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        const a = sorted[i] as string;
        const b = sorted[j] as string;
        const origin = neighbour(a, code, b);
        const destination = neighbour(b, code, a);
        if (origin === undefined || destination === undefined) continue;
        // Both ways: the hop out of the change is only ever ridden on the way in.
        for (const [o, d] of [
          [origin, destination],
          [destination, origin],
        ] as const) {
          if (queries.some((query) => query.origin === o && query.destination === d)) continue;
          queries.push({ origin: o, destination: d, station: code });
        }
      }
    }
  }
  return queries;
}

/** The two answers TRACK_T.md § Ground truth measured, kept as references. */
export const REFERENCE_QUERIES: [number, number][] = [
  [1, 37],
  [1, 49],
];

async function download(source: (typeof HK_SOURCES)[number]): Promise<HkSourceReceipt> {
  const response = await fetch(source.url, { headers: { "User-Agent": USER_AGENT } });
  if (!response.ok) throw new Error(`GET ${source.url}: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  await writeFile(join(hkRawDir(), source.file), bytes);
  return {
    id: source.id,
    url: source.url,
    file: source.file,
    licence: source.licence,
    bytes: bytes.length,
    sha256: sha256(bytes),
    lastModified: response.headers.get("last-modified") ?? "unrecorded",
    fetchedAt: new Date().toISOString(),
  };
}

export async function acquireHk(): Promise<{ sources: number; plannerQueries: number; plannerFetched: number; failed: string[] }> {
  await mkdir(plannerDir(), { recursive: true });
  let previous: HkReceipts | undefined;
  try {
    previous = await readHkReceipts();
  } catch {
    previous = undefined;
  }
  const sources: HkSourceReceipt[] = [];
  for (const source of HK_SOURCES) {
    sources.push(await download(source));
    await new Promise((resolve) => setTimeout(resolve, PLANNER_MIN_INTERVAL_MS));
  }

  const planner = new Map<string, PlannerReceipt>(
    (previous?.planner ?? []).map((receipt) => [`${receipt.origin}-${receipt.destination}`, receipt]),
  );
  let fetched = 0;
  let lastAt = 0;
  const politeFetch: PlannerFetch = async (origin, destination) => {
    const key = `${origin}-${destination}`;
    if (planner.has(key)) return cachedPlanner(origin, destination);
    if (fetched >= PLANNER_MAX_REQUESTS) throw new Error(`planner crawl would exceed ${PLANNER_MAX_REQUESTS} requests`);
    const wait = lastAt + PLANNER_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastAt = Date.now();
    fetched += 1;
    const url = plannerUrl(origin, destination);
    const response = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } });
    if (!response.ok) throw new Error(`GET ${url}: ${response.status}`);
    const body = await response.text();
    const parsed = JSON.parse(body) as PlannerResponse;
    if (parsed.errorCode !== "0") throw new Error(`planner ${key} answered errorCode ${parsed.errorCode}`);
    await writeFile(plannerFile(origin, destination), body);
    const bytes = new TextEncoder().encode(body);
    planner.set(key, { origin, destination, url, bytes: bytes.length, sha256: sha256(bytes), fetchedAt: new Date().toISOString() });
    return parsed;
  };

  const variants = mtrVariants(parseMtrLines(await readFile(join(hkRawDir(), "mtr_lines_and_stations.csv"), "utf8")));
  const failed: string[] = [];
  for (const variant of variants) {
    const crawl = await crawlVariant(
      variant.stations.map((station) => station.id),
      politeFetch,
    );
    for (const [o, d] of crawl.failed) failed.push(`${variant.route} ${variant.variant} ${o}→${d}`);
  }
  for (const query of interchangeQueries(variants)) await politeFetch(query.origin, query.destination);
  for (const [origin, destination] of REFERENCE_QUERIES) await politeFetch(origin, destination);

  const receipts: HkReceipts = {
    version: 1,
    sources,
    planner: [...planner.values()].sort((a, b) => a.origin - b.origin || a.destination - b.destination),
  };
  await writeJson(hkReceiptsPath(), receipts);
  return { sources: sources.length, plannerQueries: receipts.planner.length, plannerFetched: fetched, failed };
}

/**
 * MTR Trip Planner: crawl planning and parsing.
 *
 * The planner (`HRRoutes`) is the website's undocumented backend. Each answer
 * gives up to three routes, and each route a path of
 * `{ID, lineID, linkType: RIDE|INTERCHANGE|END, time}` where `time` is the
 * cumulative minute at which that station is reached. Two facts shape
 * everything below:
 *
 * - **The first hop is padded.** Per its T&C the estimate is "based on …
 *   weekday morning traffic hour … may take into account waiting time", and
 *   the first hop of every answer reads about a minute long (CEN→ADM 3 min
 *   where every other Island Line hop is 2). So a hop is taken from a query in
 *   which it is *not* first wherever one exists.
 * - **An answer may not ride the line asked about.** The planner returns the
 *   fastest routes, which can leave the line. A query only counts when one of
 *   its routes rides exactly the expected stations on one line; otherwise it is
 *   split in two, overlapping by one hop, until every piece does.
 *
 * Nothing here touches the network: `crawlVariant` takes the fetcher, so
 * `acquire` passes one that calls MTR and caches, and `build` passes one that
 * reads only that cache.
 */

export interface PlannerLink {
  ID: number;
  lineID: number;
  linkType: string;
  time: string;
}

export interface PlannerRoute {
  time: number;
  walkingTime: number;
  interchangeStationsNo: number;
  path: PlannerLink[];
}

export interface PlannerResponse {
  errorCode: string;
  firstTrain?: { time: string } | null;
  lastTrain?: { time: string } | null;
  routes?: PlannerRoute[];
}

export type PlannerFetch = (origin: number, destination: number) => Promise<PlannerResponse>;

export interface Hop {
  from: number;
  to: number;
  sec: number;
  /** The first hop of its query, which carries the planner's padding. */
  first: boolean;
  /**
   * The hop out of a change, walk taken off. Over 40 pairs also ridden
   * mid-journey it reads 39 s longer on average, so it still holds some wait
   * and ranks below a mid-journey reading.
   */
  afterChange?: true;
}

/** The route that rides `expected` in order on a single line, or `null` when none does. */
export function singleLineRoute(response: PlannerResponse, expected: number[]): PlannerRoute | null {
  for (const route of response.routes ?? []) {
    const path = route.path;
    if (path.length !== expected.length) continue;
    if (!path.every((link, index) => link.ID === expected[index])) continue;
    if (path.some((link) => link.linkType === "INTERCHANGE")) continue;
    if (new Set(path.map((link) => link.lineID)).size !== 1) continue;
    const minutes = path.map((link) => Number(link.time));
    if (!minutes.every((value, index) => Number.isFinite(value) && (index === 0 || value >= (minutes[index - 1] as number)))) {
      continue;
    }
    return route;
  }
  return null;
}

/** The hops of the route that rides `expected` in order on a single line, or `null` when no route does. */
export function singleLineHops(response: PlannerResponse, expected: number[]): Hop[] | null {
  const route = singleLineRoute(response, expected);
  return route ? routeHops(route) : null;
}

/**
 * Every ride hop of one route. An `INTERCHANGE` link's time is the arrival at
 * the change station on the old line, so the hop into it is an ordinary ride.
 * The hop out of it, on the new line, also holds the walk between platforms
 * and some wait: on a route that changes once, `walkingTime` is that walk and
 * is taken off, and the hop is marked `afterChange`; on a route that changes
 * more often the walk cannot be split, so that hop is dropped. A hop that comes
 * out at zero or less is rounding, not a ride.
 */
export function routeHops(route: PlannerRoute): Hop[] {
  const path = route.path;
  const changes = path.filter((link) => link.linkType === "INTERCHANGE").length;
  const hops: Hop[] = [];
  for (let i = 1; i < path.length; i += 1) {
    const prev = path[i - 1] as PlannerLink;
    const link = path[i] as PlannerLink;
    let sec = (Number(link.time) - Number(prev.time)) * 60;
    const afterChange = prev.linkType === "INTERCHANGE";
    if (afterChange) {
      if (changes !== 1) continue;
      sec -= route.walkingTime * 60;
    }
    if (!(sec > 0) || prev.ID === link.ID) continue;
    hops.push({ from: prev.ID, to: link.ID, sec, first: i === 1, ...(afterChange ? { afterChange: true as const } : {}) });
  }
  return hops;
}

export interface InterchangeWalk {
  station: number;
  fromLine: number;
  toLine: number;
  walkSec: number;
}

/**
 * The walk of every route that changes line exactly once, attributed to that
 * station. A route that changes twice reports one total for both changes,
 * which no single station owns, so it is left out.
 */
export function interchangeWalks(response: PlannerResponse): InterchangeWalk[] {
  const walks: InterchangeWalk[] = [];
  for (const route of response.routes ?? []) {
    if (route.interchangeStationsNo !== 1) continue;
    const index = route.path.findIndex((link) => link.linkType === "INTERCHANGE");
    if (index <= 0 || !Number.isInteger(route.walkingTime) || route.walkingTime < 0) continue;
    const link = route.path[index] as PlannerLink;
    walks.push({
      station: link.ID,
      fromLine: (route.path[index - 1] as PlannerLink).lineID,
      toLine: link.lineID,
      walkSec: route.walkingTime * 60,
    });
  }
  return walks;
}

export interface VariantCrawl {
  hops: Hop[];
  /** Pieces no query could answer on one line, even at a single hop. */
  failed: [number, number][];
  /** Every `[origin, destination]` asked, in order. */
  queries: [number, number][];
}

/**
 * Crawls one variant end to end, bisecting any piece the planner answers off
 * the line. The halves overlap by one hop, so the hop the right half pads is
 * one the left half rode in the middle.
 */
export async function crawlVariant(stations: number[], fetch: PlannerFetch): Promise<VariantCrawl> {
  const result: VariantCrawl = { hops: [], failed: [], queries: [] };
  const visit = async (piece: number[]): Promise<void> => {
    const origin = piece[0] as number;
    const destination = piece.at(-1) as number;
    result.queries.push([origin, destination]);
    const hops = singleLineHops(await fetch(origin, destination), piece);
    if (hops) {
      result.hops.push(...hops);
      return;
    }
    if (piece.length <= 2) {
      result.failed.push([origin, destination]);
      return;
    }
    const mid = Math.floor((piece.length - 1) / 2);
    await visit(piece.slice(0, mid + 2));
    await visit(piece.slice(mid));
  };
  if (stations.length >= 2) await visit(stations);
  return result;
}

export type RunTimeProvenance = "planner-mid" | "planner-reverse" | "planner-after-change" | "fallback";

export interface RunTime {
  sec: number;
  /** How many planner hops the value was taken from. */
  observations: number;
  provenance: RunTimeProvenance;
}

function medianSec(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}

/**
 * One run time per directed station pair, keyed `"<from>><to>"`, in priority
 * order: the pair ridden mid-query; else the reverse pair ridden mid-query
 * (a terminus first hop is the opposite variant's last hop); else the pair, or
 * its reverse, ridden straight after a change (`planner-after-change`, which
 * may hold some wait); else the padded first hop itself, marked `fallback`.
 */
export function resolveRunTimes(hops: Hop[]): Map<string, RunTime> {
  const mid = new Map<string, number[]>();
  const after = new Map<string, number[]>();
  const first = new Map<string, number[]>();
  for (const hop of hops) {
    const bucket = hop.first ? first : hop.afterChange ? after : mid;
    const key = `${hop.from}>${hop.to}`;
    const list = bucket.get(key) ?? [];
    list.push(hop.sec);
    bucket.set(key, list);
  }
  const times = new Map<string, RunTime>();
  for (const key of new Set([...mid.keys(), ...after.keys(), ...first.keys()])) {
    const [from, to] = key.split(">");
    const reversed = `${to}>${from}`;
    const own = mid.get(key);
    const reverse = mid.get(reversed);
    const changed = after.get(key) ?? after.get(reversed);
    const chosen: [number[], RunTimeProvenance] = own
      ? [own, "planner-mid"]
      : reverse
        ? [reverse, "planner-reverse"]
        : changed
          ? [changed, "planner-after-change"]
          : [first.get(key) as number[], "fallback"];
    times.set(key, { sec: medianSec(chosen[0]), observations: chosen[0].length, provenance: chosen[1] });
  }
  return times;
}

/**
 * MTR's Light Rail Schedule page: first and last train at every stop of every
 * route, in both directions. It is the only published source of Light Rail
 * stop-to-stop times, at one-minute resolution.
 *
 * Each route is a `list_btn` link titled with the route number, followed by a
 * table whose header names the two destinations (`To Siu Hong`, `To Sam
 * Shing`) and whose rows are `stop | first→A | first→B | last→A | last→B`. A
 * `-` means the route does not call there in that direction — the one-way
 * loops at Shan King and Ming Kum. The two circular routes (705, 706) run one
 * way only, so their tables have one destination-less column each for first
 * and last train.
 */

export interface LrScheduleRow {
  stop: string;
  /** Minutes after midnight on the clock, by destination column; `null` where it does not call. */
  first: (number | null)[];
  last: (number | null)[];
}

export interface LrScheduleRoute {
  route: string;
  /** One per direction column; empty for a circular route's single column. */
  destinations: string[];
  rows: LrScheduleRow[];
}

const text = (html: string): string =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

function minutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function parseLrSchedule(html: string): LrScheduleRoute[] {
  const routes: LrScheduleRoute[] = [];
  const blocks = html.split(/<a class="list_btn"/).slice(1);
  for (const block of blocks) {
    const route = /title="([^"]+)"/.exec(block)?.[1]?.trim();
    const table = /<table[\s\S]*?<\/table>/.exec(block)?.[0];
    if (!route || !table) continue;
    const heads = [...table.matchAll(/<span class="sdleHead">([\s\S]*?)<\/span>/g)].map((match) =>
      text(match[1] as string).replace(/^To /, ""),
    );
    const columns = heads.length === 0 ? 1 : 2;
    if (heads.length !== 0 && heads.length < 4) throw new Error(`Light Rail ${route}: unreadable header`);
    const rows: LrScheduleRow[] = [];
    for (const [, row] of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
      const cells = [...(row as string).matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((match) => text(match[1] as string));
      if (cells.length === 0) continue;
      if (cells.length !== 1 + 2 * columns) throw new Error(`Light Rail ${route}: row with ${cells.length} cells`);
      const times = cells.slice(1).map(minutes);
      rows.push({ stop: cells[0] as string, first: times.slice(0, columns), last: times.slice(columns) });
    }
    // The header repeats both destinations under "First train" and "Last train".
    routes.push({ route, destinations: heads.slice(0, columns === 2 ? 2 : 0), rows });
  }
  return routes;
}

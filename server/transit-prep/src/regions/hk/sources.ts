/**
 * Pinned Hong Kong sources and the facts the HK build cannot read from them.
 *
 * Two kinds of source, with different terms (docs/tracks/TRACK_T.md § Licences):
 * - MTR open data (`opendata.mtr.com.hk`), under the data.gov.hk terms: free use
 *   with attribution.
 * - Pages and the Trip Planner backend on `www.mtr.com.hk`, which publish no
 *   reuse licence. The site's Terms of Use (July 2022) limit use to personal,
 *   non-commercial use and forbid publishing derivative works without MTR's
 *   written permission, so a generation built from them is a dry run until the
 *   owner has that permission. They are fetched once, politely, by `acquire`
 *   and never by `build` or the browser.
 *
 * `service_hours_search.php` is deliberately absent: the site's robots.txt
 * disallows it, so the service span comes from the planner's own first and last
 * trains instead.
 */

export interface HkSource {
  id: string;
  url: string;
  /** Path under `raw/hk/`. */
  file: string;
  licence: "data.gov.hk" | "mtr-website";
}

export const HK_SOURCES: HkSource[] = [
  {
    id: "mtr-lines-and-stations",
    url: "https://opendata.mtr.com.hk/data/mtr_lines_and_stations.csv",
    file: "mtr_lines_and_stations.csv",
    licence: "data.gov.hk",
  },
  {
    id: "light-rail-routes-and-stops",
    url: "https://opendata.mtr.com.hk/data/light_rail_routes_and_stops.csv",
    file: "light_rail_routes_and_stops.csv",
    licence: "data.gov.hk",
  },
  {
    id: "mtr-train-frequency",
    url: "https://www.mtr.com.hk/en/customer/services/train_service_index.html",
    file: "train_service_index.html",
    licence: "mtr-website",
  },
  {
    id: "light-rail-schedule",
    url: "https://www.mtr.com.hk/en/customer/services/schedule_index.html",
    file: "schedule_index.html",
    licence: "mtr-website",
  },
];

export const plannerUrl = (origin: number, destination: number): string =>
  `https://www.mtr.com.hk/share/customer/jp/api/HRRoutes/?o=${origin}&d=${destination}&lang=E`;

/** At most one website request per second, and never more than this many in a crawl. */
export const PLANNER_MIN_INTERVAL_MS = 1100;
export const PLANNER_MAX_REQUESTS = 300;

/** Heavy-rail line names as MTR's pages print them, and the route `longName`. */
export const MTR_LINE_NAMES: Record<string, string> = {
  AEL: "Airport Express",
  DRL: "Disneyland Resort Line",
  EAL: "East Rail Line",
  ISL: "Island Line",
  KTL: "Kwun Tong Line",
  SIL: "South Island Line",
  TCL: "Tung Chung Line",
  TKL: "Tseung Kwan O Line",
  TML: "Tuen Ma Line",
  TWL: "Tsuen Wan Line",
};

/**
 * Line colours where OSM carries no `colour` on the line's route relation: the
 * community `LINE_COLORS` table (docs/tracks/TRACK_T.md § T1a).
 */
export const MTR_LINE_COLORS: Record<string, string> = {
  EAL: "5EB7E8",
  TCL: "F7943E",
  TML: "923011",
  AEL: "00888A",
  DRL: "F173AC",
  KTL: "00AB4E",
  TWL: "ED1D24",
  ISL: "007DC5",
  TKL: "7D499D",
  SIL: "BAC429",
};

/** MTR's Light Rail brand gold, for an LR route OSM gives no colour. */
export const LIGHT_RAIL_COLOR = "D3A809";

/**
 * The frequency table's footnote: "During early morning and late night hours,
 * trains will operate at frequencies up to 12 minutes on [every heavy-rail line
 * including the Airport Express], up to 21 minutes on the East Rail Line (Sheung
 * Shui - Lo Wu/ Lok Ma Chau), and up to 25 minutes on some of the Light Rail
 * routes." East Rail's headway is its Admiralty–Sheung Shui trunk, so 12 applies
 * to it too; Light Rail takes its stated maximum.
 */
export const EARLY_LATE_MIN = { heavyRail: 12, lightRail: 25 } as const;

/** Before this hour and from `LATE_FROM_HOUR` on, the footnote maxima apply. */
export const EARLY_BEFORE_HOUR = 7;
export const LATE_FROM_HOUR = 23;

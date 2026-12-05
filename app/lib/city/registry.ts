/**
 * The cities Umbra publishes its own datasets for, and how to tell which one a
 * request is in.
 *
 * Everywhere else runs on the generic path (MapTiler tiles, Overpass), so a
 * `null` answer is normal, not an error. The rectangles are deliberately
 * coarse: they decide which city's published datasets are worth asking about,
 * not where those datasets have coverage. Each dataset still declines an area
 * it does not cover (northern Shenzhen sits inside the HK rectangle, and HK
 * data says nothing about it).
 *
 * Shared by Track T (transit) and Track K (Hong Kong shade); see
 * `docs/tracks/TRACK_T.md` § T0.
 */

export type CityId = "nyc" | "hk";

/** A plain lat/lon rectangle, the same shape as `GeoBounds` and `BBox`. */
export interface CityBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface City {
  bounds: CityBounds;
  /** The IANA zone the city's published datasets are built in. */
  zone: string;
}

export const CITIES: Record<CityId, City> = {
  // The five boroughs, padded slightly: the rectangle the shed permits used first.
  nyc: { bounds: { south: 40.47, west: -74.27, north: 40.93, east: -73.68 }, zone: "America/New_York" },
  // The SAR including Lantau and the outlying islands.
  hk: { bounds: { south: 22.13, west: 113.82, north: 22.57, east: 114.45 }, zone: "Asia/Hong_Kong" },
};

const CITY_IDS = Object.keys(CITIES) as CityId[];

/** The city whose rectangle contains this point, or `null`. */
export function cityAt(lng: number, lat: number): CityId | null {
  for (const id of CITY_IDS) {
    const { south, west, north, east } = CITIES[id].bounds;
    if (lat >= south && lat <= north && lng >= west && lng <= east) return id;
  }
  return null;
}

/**
 * The city a bbox belongs to, decided by its centre. A route bbox is a few
 * kilometres across at most, so its centre is where the trip is.
 */
export function cityFor(bbox: CityBounds): CityId | null {
  return cityAt((bbox.west + bbox.east) / 2, (bbox.south + bbox.north) / 2);
}

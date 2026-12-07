/**
 * Track M (reel map): places the owner saved from short videos, with the facts
 * a walker needs to fit them into a day. "Saved places" already names
 * SearchBar's starred search results (`umbra:savedPlaces`), so this code says
 * "reels". Schema: `docs/tracks/TRACK_M.md` § Contracts.
 */

export type ReelCategory = "eat" | "cafe" | "shop" | "sight" | "outdoor" | "do" | "event";

export type ReelRegion = "Hong Kong Island" | "Kowloon" | "New Territories" | "Lantau & Islands";

/**
 * How well the coordinates are known: `exact` is a building, `street` is
 * somewhere on the named street or estate, `area` is only the neighbourhood
 * (drawn as a dashed ring, never as a confident pin).
 */
export type ReelPrecision = "exact" | "street" | "area";

export interface ReelPlace {
  key: string;
  name: string;
  cat: ReelCategory;
  hood: string;
  district: string;
  region: ReelRegion;
  addr: string;
  lat: number;
  lng: number;
  prec: ReelPrecision;
  /** `osm`: matched to a building through OpenStreetMap. `estimate`: placed by hand. */
  geo: "osm" | "estimate";
  /** Nearest MTR station by straight line, its distance, and a walking estimate. */
  mtr: string;
  mtrM: number;
  walkMin: number;
  /** Suggested minutes to allow, and when to go. */
  mins: number;
  best: string;
  note: string;
  /** Reel numbers this place appears in. */
  reels: number[];
  /** Other saved places within 700 m: [key, metres], nearest first. */
  nearby: [string, number][];
}

export interface Reel {
  n: number;
  title: string;
  kind: string;
  about: string;
  /** The date the owner saved it, as written in the source sheet (M/D/YYYY). */
  saved: string;
  url: string;
  /** Keys of the places this reel names that could be located. */
  places: string[];
  /** Venues the reel names that have no address. */
  unlocated: string[];
  tips: string;
  when: string;
  /** Last day of a time-limited event (YYYY-MM-DD), or empty. */
  until: string;
  ended: boolean;
  /** Why a reel with no places is not on the map. */
  mapNote: string;
}

export interface ReelDataset {
  city: "hk";
  builtOn: string;
  reels: Reel[];
  places: Record<string, ReelPlace>;
}

/** M6: one territory's land, from the HAD district boundaries clipped to the OpenStreetMap coastline. */
export interface ReelTerritory {
  type: "Feature";
  properties: { region: ReelRegion; districts: string[] };
  geometry: { type: "MultiPolygon"; coordinates: [number, number][][][] };
}

export interface ReelTerritories {
  type: "FeatureCollection";
  features: ReelTerritory[];
}

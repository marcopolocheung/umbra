/**
 * The cities this pipeline publishes for. A generation id starts with its
 * region (`nyc-…`, `hk-…`), and the R2 prefix and pointer dataset follow from
 * it, so one bucket holds every city and a pointer never names another city's
 * generation. Mirrors `CityId` in `app/lib/city/registry.ts`, which the client
 * parser checks the pointer against.
 */

export type Region = "nyc" | "hk";

const REGIONS: readonly Region[] = ["nyc", "hk"];

/** The region a generation id belongs to; throws for an id no region owns. */
export function regionOfGeneration(generation: string): Region {
  const prefix = generation.slice(0, generation.indexOf("-"));
  const region = REGIONS.find((candidate) => candidate === prefix);
  if (!region) throw new Error(`generation ${generation} names no known region`);
  return region;
}

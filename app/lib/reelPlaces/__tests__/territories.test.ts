import { describe, expect, it } from "vitest";
import { CITIES } from "../../city/registry";
import { REEL_TERRITORIES } from "../categories";
import { REEL_STREET_ZOOM, REEL_TERRITORY_ZOOM, territoryOpacity } from "../compose";
import places from "../data/hk-places.json";
import data from "../data/hk-territories.json";
import { loadReelTerritories } from "../load";
import type { ReelDataset, ReelTerritories } from "../types";

const territories = data as unknown as ReelTerritories;
const dataset = places as unknown as ReelDataset;

/** Even-odd ray casting over every ring of a MultiPolygon: inside an outer ring and not in a hole. */
function inside(lng: number, lat: number, polygons: [number, number][][][]): boolean {
  let hit = false;
  for (const polygon of polygons)
    for (const ring of polygon)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit;
      }
  return hit;
}

/** Rough area in km² (shoelace on degrees, scaled at Hong Kong's latitude). */
function km2(polygons: [number, number][][][]): number {
  const k = 111.32 * 111.32 * Math.cos((22.35 * Math.PI) / 180);
  let a = 0;
  for (const polygon of polygons)
    polygon.forEach((ring, r) => {
      let s = 0;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
      a += (r === 0 ? 1 : -1) * Math.abs(s / 2);
    });
  return a * k;
}

describe("the Hong Kong territory outlines", () => {
  it("has the four territories the reel data uses, once each, all inside Hong Kong", () => {
    const regions = territories.features.map((f) => f.properties.region).sort();
    expect(regions).toEqual(Object.keys(REEL_TERRITORIES).sort());
    const { south, north, west, east } = CITIES.hk.bounds;
    for (const f of territories.features) {
      expect(f.geometry.type).toBe("MultiPolygon");
      for (const ring of f.geometry.coordinates.flat())
        for (const [lng, lat] of ring) {
          expect(lng).toBeGreaterThan(west);
          expect(lng).toBeLessThan(east);
          expect(lat).toBeGreaterThan(south);
          expect(lat).toBeLessThan(north);
        }
    }
  });

  it("covers Hong Kong's land (about 1,110 km²), not the sea the district outlines take in", () => {
    const total = territories.features.reduce((s, f) => s + km2(f.geometry.coordinates), 0);
    expect(total).toBeGreaterThan(1050);
    expect(total).toBeLessThan(1200);
  });

  it("puts nearly every saved place on its own territory's land", () => {
    const poly = new Map(territories.features.map((f) => [f.properties.region, f.geometry.coordinates]));
    const all = Object.values(dataset.places);
    const own = all.filter((p) => inside(p.lng, p.lat, poly.get(p.region) ?? []));
    // A pier, a ferry or a seafront promenade can sit just past the simplified coastline.
    expect(own.length / all.length).toBeGreaterThan(0.9);
    // And no place lands on another territory's land.
    for (const p of all)
      for (const [region, coords] of poly) if (region !== p.region) expect(inside(p.lng, p.lat, coords), `${p.key} in ${region}`).toBe(false);
  });

  it("loads lazily as one chunk", async () => {
    expect((await loadReelTerritories()).features).toHaveLength(4);
  });
});

describe("territoryOpacity", () => {
  it("is whole below zoom 13, gone by street zoom, and fades between", () => {
    expect(territoryOpacity(10)).toBe(1);
    expect(territoryOpacity(REEL_TERRITORY_ZOOM)).toBe(1);
    expect(territoryOpacity(14)).toBeCloseTo(0.5, 6);
    expect(territoryOpacity(REEL_STREET_ZOOM)).toBe(0);
    expect(territoryOpacity(18)).toBe(0);
  });
});

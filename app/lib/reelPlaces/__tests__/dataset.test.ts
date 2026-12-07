import { describe, expect, it } from "vitest";
import { CITIES } from "../../city/registry";
import { REEL_CATEGORIES } from "../categories";
import data from "../data/hk-places.json";
import { loadReelPlaces } from "../load";
import type { ReelDataset } from "../types";

const dataset = data as unknown as ReelDataset;
const places = Object.values(dataset.places);
const REGIONS = ["Hong Kong Island", "Kowloon", "New Territories", "Lantau & Islands"];

describe("the Hong Kong reel dataset", () => {
  it("gives every place a known category, region and precision, inside Hong Kong", () => {
    const { south, north, west, east } = CITIES.hk.bounds;
    expect(places.length).toBeGreaterThan(100);
    for (const p of places) {
      expect(REEL_CATEGORIES[p.cat], p.key).toBeDefined();
      expect(REGIONS, p.key).toContain(p.region);
      expect(["exact", "street", "area"], p.key).toContain(p.prec);
      expect(p.lat, p.key).toBeGreaterThan(south);
      expect(p.lat, p.key).toBeLessThan(north);
      expect(p.lng, p.key).toBeGreaterThan(west);
      expect(p.lng, p.key).toBeLessThan(east);
    }
  });

  it("keeps reels and places consistent in both directions", () => {
    const reelNumbers = new Set(dataset.reels.map((r) => r.n));
    for (const r of dataset.reels) {
      for (const key of r.places) expect(dataset.places[key]?.reels, `${r.n} → ${key}`).toContain(r.n);
      // A reel off the map must say why.
      if (r.places.length === 0) expect(r.mapNote, `reel ${r.n}`).not.toBe("");
    }
    for (const p of places) {
      expect(p.reels.length, p.key).toBeGreaterThan(0);
      for (const n of p.reels) expect(reelNumbers.has(n), `${p.key} → ${n}`).toBe(true);
      for (const [k] of p.nearby) expect(dataset.places[k], `${p.key} nearby ${k}`).toBeDefined();
    }
  });

  it("only claims building precision for places it actually matched", () => {
    // `geo: "osm"` coordinates came from a building match; an area-only place never claims one.
    for (const p of places) if (p.prec === "area") expect(p.geo, p.key).toBe("estimate");
  });

  it("loads once and hands back the same dataset", async () => {
    const [a, b] = await Promise.all([loadReelPlaces(), loadReelPlaces()]);
    expect(a).toBe(b);
    expect(Object.keys(a.places).length).toBe(places.length);
  });
});

import { describe, expect, it } from "vitest";
import { composeReelLayer, countId, REEL_STREET_ZOOM } from "../compose";
import type { ScreenPoint } from "../layout";

// Six pins in one block, two a little way off, one far away.
const POINTS: ScreenPoint[] = [
  { key: "a", x: 500, y: 400 }, { key: "b", x: 510, y: 405 }, { key: "c", x: 505, y: 415 },
  { key: "d", x: 495, y: 395 }, { key: "e", x: 515, y: 392 }, { key: "f", x: 503, y: 408 },
  { key: "g", x: 560, y: 400 }, { key: "h", x: 470, y: 450 },
  { key: "far", x: 900, y: 100 },
];

describe("composeReelLayer", () => {
  it("merges a block into one count below street zoom and keeps every place accounted for", () => {
    const layer = composeReelLayer(POINTS, 13, null);
    const counted = layer.counts.flatMap((c) => c.members.map((m) => m.key));
    expect([...counted, ...layer.singles.map((s) => s.key)].sort()).toEqual(POINTS.map((p) => p.key).sort());
    expect(layer.counts.some((c) => c.members.length >= 6)).toBe(true);
    expect(layer.singles.map((s) => s.key)).toContain("far");
    expect(layer.fan).toBeNull();
  });

  it("shows every place as its own pin at street zoom", () => {
    const layer = composeReelLayer(POINTS, REEL_STREET_ZOOM, null);
    expect(layer.counts).toHaveLength(0);
    expect(layer.singles).toHaveLength(POINTS.length);
  });

  it("opens a count on a ring and clears its neighbours out of the ring's circle", () => {
    const closed = composeReelLayer(POINTS, 13, null);
    const block = closed.counts.reduce((a, b) => (a.members.length >= b.members.length ? a : b));
    const open = composeReelLayer(POINTS, 13, block.id);
    expect(open.fan?.id).toBe(block.id);
    expect(open.fan?.pins.map((p) => p.key).sort()).toEqual(block.members.map((m) => m.key).sort());
    // The opened count is not drawn as a count any more.
    expect(open.counts.find((c) => c.id === block.id)).toBeUndefined();
    const { x, y, clear } = open.fan!;
    for (const item of [...open.singles, ...open.counts]) {
      expect(Math.hypot(item.x - x, item.y - y), "a neighbour left inside the ring").toBeGreaterThanOrEqual(clear);
    }
    // Things that were already clear stay where they were.
    const far = open.singles.find((s) => s.key === "far")!;
    expect([far.x, far.y, far.pushed]).toEqual([900, 100, false]);
  });

  it("opens nothing when the stored count no longer exists", () => {
    expect(composeReelLayer(POINTS, 13, countId([{ key: "a", x: 0, y: 0 }, { key: "zz", x: 0, y: 0 }])).fan).toBeNull();
    expect(composeReelLayer(POINTS, REEL_STREET_ZOOM, composeReelLayer(POINTS, 13, null).counts[0].id).fan).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { type Body, cluster, collideStep, fanSlots, makeRoom, type ScreenPoint } from "../layout";

// A deterministic scatter: a dense knot (a Central-like block) plus outliers.
function scatter(n: number, seed = 7): ScreenPoint[] {
  let s = seed;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  return Array.from({ length: n }, (_, i) => {
    const dense = i % 3 !== 0;
    return { key: `p${i}`, x: dense ? 400 + rnd() * 60 : rnd() * 900, y: dense ? 300 + rnd() * 60 : rnd() * 700, weight: i % 5 === 0 ? 2 : 1 };
  });
}

function segmentsCross(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean {
  const o = (p: [number, number], q: [number, number], r: [number, number]) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

describe("cluster", () => {
  const points = scatter(90);
  const clusters = cluster(points, 40);

  it("puts every point in exactly one cluster", () => {
    const seen = clusters.flatMap((c) => c.members.map((m) => m.key)).sort();
    expect(seen).toEqual(points.map((p) => p.key).sort());
  });

  it("keeps every member within the radius of its seed, and seeds a radius apart", () => {
    for (const c of clusters) {
      for (const m of c.members) expect(Math.hypot(m.x - c.seed.x, m.y - c.seed.y)).toBeLessThan(40);
    }
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        expect(Math.hypot(clusters[i].seed.x - clusters[j].seed.x, clusters[i].seed.y - clusters[j].seed.y)).toBeGreaterThanOrEqual(40);
      }
    }
  });

  it("does not depend on input order", () => {
    const shuffled = [...points].reverse();
    const key = (cs: ReturnType<typeof cluster>) => cs.map((c) => c.members.map((m) => m.key).sort().join(",")).sort();
    expect(key(cluster(shuffled, 40))).toEqual(key(clusters));
  });

  it("actually merges the dense knot", () => {
    expect(clusters.length).toBeLessThan(points.length / 2);
  });
});

describe("fanSlots", () => {
  it("opens up to 12 members without crossing leader lines", () => {
    for (let n = 2; n <= 12; n++) {
      // Members scattered around the centre in a convex arrangement.
      const members = Array.from({ length: n }, (_, i) => {
        const a = (i * 2.399) % (2 * Math.PI); // golden-angle order, so input order ≠ bearing order
        const r = 8 + (i % 3) * 5;
        return { key: `m${i}`, x: 500 + r * Math.cos(a), y: 400 + r * Math.sin(a) };
      });
      const { slots } = fanSlots(500, 400, members, 32);
      const segs = members.map((m) => [[m.x, m.y], [slots.get(m.key)!.x, slots.get(m.key)!.y]] as [[number, number], [number, number]]);
      for (let i = 0; i < segs.length; i++) {
        for (let j = i + 1; j < segs.length; j++) expect(segmentsCross(segs[i][0], segs[i][1], segs[j][0], segs[j][1])).toBe(false);
      }
    }
  });

  it("spaces slots at least the gap apart, on two rings past 12", () => {
    const members = scatter(20).map((p) => ({ ...p, x: 500 + (p.x % 30), y: 400 + (p.y % 30) }));
    const { slots, radius } = fanSlots(515, 415, members, 32);
    const pts = [...slots.values()];
    expect(pts).toHaveLength(20);
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)).toBeGreaterThan(28);
    }
    const radii = new Set(pts.map((p) => Math.round(Math.hypot(p.x - 515, p.y - 415))));
    expect(radii.size).toBe(2);
    expect(Math.max(...radii)).toBe(Math.round(radius));
  });
});

describe("makeRoom", () => {
  it("leaves no neighbour inside the clear circle and keeps their direction", () => {
    const others = scatter(60);
    const moved = makeRoom(430, 330, 90, others);
    for (const p of others) {
      const at = moved.get(p.key) ?? p;
      expect(Math.hypot(at.x - 430, at.y - 330)).toBeGreaterThanOrEqual(90);
      if (moved.has(p.key) && Math.hypot(p.x - 430, p.y - 330) > 0.01) {
        const before = Math.atan2(p.y - 330, p.x - 430);
        const after = Math.atan2(at.y - 330, at.x - 430);
        expect(Math.abs(before - after)).toBeLessThan(1e-9);
      }
    }
  });

  it("does not touch points already outside", () => {
    expect(makeRoom(0, 0, 50, [{ key: "far", x: 200, y: 0 }]).size).toBe(0);
  });
});

describe("collideStep", () => {
  const bodiesFrom = (pts: ScreenPoint[]): Body[] => pts.map((p) => ({ key: p.key, ax: p.x, ay: p.y, ox: 0, oy: 0 }));
  const minGap = (bs: Body[]) => {
    let m = Infinity;
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) m = Math.min(m, Math.hypot(bs[i].ax + bs[i].ox - bs[j].ax - bs[j].ox, bs[i].ay + bs[i].oy - bs[j].ay - bs[j].oy));
    return m;
  };

  it("converges to no overlap, coincident bodies included", () => {
    const pts = scatter(40);
    pts.push({ key: "twinA", x: 420, y: 320 }, { key: "twinB", x: 420, y: 320 });
    const bodies = bodiesFrom(pts);
    let worst = Infinity;
    for (let frame = 0; frame < 300 && worst > 0; frame++) worst = collideStep(bodies, 26);
    expect(worst).toBe(0);
    expect(minGap(bodies)).toBeGreaterThanOrEqual(26 - 1e-6);
  });

  it("never moves the gripped body", () => {
    const bodies = bodiesFrom(scatter(30));
    const gripped = bodies[1];
    gripped.ox = 12;
    gripped.oy = -7;
    for (let frame = 0; frame < 200; frame++) collideStep(bodies, 26, gripped.key);
    expect([gripped.ox, gripped.oy]).toEqual([12, -7]);
  });
});

import { describe, expect, it } from "vitest";
import { COIN_FRICTION } from "../../lineBadges";
import { flingVelocity, type PinBody, pullOffset, REEL_MAX_PULL_PX, REEL_PIN_MIN_DIST_PX, settleStep, snapToRest } from "../drag";

const body = (key: string, ax: number, ay: number, ox = 0, oy = 0, vx = 0, vy = 0): PinBody => ({ key, ax, ay, ox, oy, vx, vy });
const gap = (a: PinBody, b: PinBody) => Math.hypot(a.ax + a.ox - b.ax - b.ox, a.ay + a.oy - b.ay - b.oy);
const minGap = (bs: PinBody[]) => {
  let m = Infinity;
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) m = Math.min(m, gap(bs[i], bs[j]));
  return m;
};

/** Runs frames of `dt` ms until nothing moves, or gives up. Returns the frames it took. */
function settle(bodies: PinBody[], gripped: string | null = null, dt = 16, max = 600): number {
  for (let frame = 1; frame <= max; frame++) if (!settleStep(bodies, dt, gripped)) return frame;
  return Infinity;
}

describe("pullOffset", () => {
  it("follows the pointer near home and never stretches past the band", () => {
    const near = pullOffset(6, 8);
    expect(Math.hypot(near.x, near.y)).toBeCloseTo(10, 0);
    const far = pullOffset(150, 200);
    const d = Math.hypot(far.x, far.y);
    expect(d).toBeLessThan(REEL_MAX_PULL_PX);
    expect(d).toBeGreaterThan(REEL_MAX_PULL_PX * 0.95);
    // Same direction as the pull.
    expect(far.x / far.y).toBeCloseTo(3 / 4, 6);
    expect(pullOffset(0, 0)).toEqual({ x: 0, y: 0 });
  });

  it("stiffens: each further px of pull moves the pin less", () => {
    const at = (r: number) => Math.hypot(pullOffset(r, 0).x, 0);
    expect(at(40) - at(20)).toBeGreaterThan(at(140) - at(120));
  });
});

describe("flingVelocity", () => {
  const samples: [number, number, number][] = [[0, 0, 0], [16, 8, -4], [32, 16, -8]];

  it("is the slope of the last moves when let go at once", () => {
    const v = flingVelocity(samples, 32);
    expect(v.vx).toBeCloseTo(0.5, 6);
    expect(v.vy).toBeCloseTo(-0.25, 6);
  });

  it("bleeds off with the coin's friction while the pointer sits still", () => {
    const v = flingVelocity(samples, 32 + 100);
    expect(v.vx).toBeCloseTo(0.5 * Math.exp(-COIN_FRICTION * 100), 6);
    expect(Math.hypot(flingVelocity(samples, 32 + 1000).vx, 0)).toBeLessThan(0.0001);
  });

  it("has nothing to throw without two samples", () => {
    expect(flingVelocity([[0, 5, 5]], 0)).toEqual({ vx: 0, vy: 0 });
  });
});

describe("settleStep", () => {
  it("springs a released pin home, overshooting on the way (the coin's wobble)", () => {
    const pin = body("a", 100, 100, 60, 0);
    let overshot = false;
    for (let i = 0; i < 400 && settleStep([pin], 16, null); i++) if (pin.ox < -1) overshot = true;
    expect(overshot).toBe(true);
    expect(Math.abs(pin.ox)).toBeLessThan(0.5);
  });

  it("carries a fling: a pin thrown from home travels before it comes back", () => {
    const pin = body("a", 100, 100, 0, 0, 1.5, 0);
    let farthest = 0;
    for (let i = 0; i < 400 && settleStep([pin], 16, null); i++) farthest = Math.max(farthest, pin.ox);
    expect(farthest).toBeGreaterThan(20);
    expect(Math.abs(pin.ox)).toBeLessThan(0.5);
  });

  it("lets a dragged pin shove its neighbours aside without giving ground itself", () => {
    const dragged = body("d", 100, 100, 30, 0);
    const neighbour = body("n", 140, 100);
    for (let i = 0; i < 20; i++) settleStep([dragged, neighbour], 16, "d");
    expect([dragged.ox, dragged.oy]).toEqual([30, 0]);
    expect(gap(dragged, neighbour)).toBeGreaterThanOrEqual(REEL_PIN_MIN_DIST_PX - 0.5);
    expect(neighbour.ox).toBeGreaterThan(0);
  });

  it("settles a crowd of pins on one building to rest with no overlap", () => {
    const crowd = Array.from({ length: 8 }, (_, i) => body(`p${i}`, 300 + (i % 3) * 4, 300 + Math.floor(i / 3) * 4));
    const frames = settle(crowd);
    expect(frames).toBeLessThan(Infinity);
    expect(minGap(crowd)).toBeGreaterThanOrEqual(REEL_PIN_MIN_DIST_PX - 1);
  });

  it("keeps reporting motion while a pin is gripped, so the frame loop runs", () => {
    expect(settleStep([body("d", 0, 0, 10, 0)], 16, "d")).toBe(true);
  });
});

describe("snapToRest", () => {
  it("snaps free pins home at once and leaves no overlap, without moving the gripped one", () => {
    const pins = [body("g", 100, 100, 20, 5), body("a", 110, 100, 40, 40, 1, 1), body("b", 300, 300, -12, 7, -1, 0)];
    snapToRest(pins, "g");
    expect([pins[0].ox, pins[0].oy]).toEqual([20, 5]);
    expect([pins[2].ox, pins[2].oy, pins[2].vx]).toEqual([0, 0, 0]);
    expect(minGap(pins)).toBeGreaterThanOrEqual(REEL_PIN_MIN_DIST_PX - 0.01);
  });
});

/**
 * Street-zoom pin physics for the reel layer (Track M, M4). Pure functions over
 * screen-px offsets from each pin's true spot, built on the transit coin's
 * rubber band, spring and friction (`lineBadges.ts`) and the layer's
 * collision step (`layout.ts`).
 */
import { COIN_FRICTION, rubberBand, springStep } from "../lineBadges";
import { type Body, collideStep } from "./layout";

/** How far a dragged pin can stretch from its true spot, in px; the band never reaches it. */
export const REEL_MAX_PULL_PX = 90;
/** Pins closer than this shove each other apart: a 24px bullet, its hard shadow and a hair. */
export const REEL_PIN_MIN_DIST_PX = 28;
/** A press must travel this far before it becomes a drag, so a tap still opens the entry. */
export const REEL_DRAG_SLOP_PX = 5;
/** Fastest a shove can send a neighbour, px/ms, so a hard fling can't launch one off screen. */
const MAX_SHOVE_PX_MS = 3;
/** Below this speed (px/ms) a free pin counts as settled. */
const REST_PX_MS = 0.004;
/** A pin no neighbour holds off counts as home within this many px. */
const REST_OFFSET_PX = 0.3;

/** A pin in the simulation: its true spot, offset from it, and velocity in px/ms. */
export interface PinBody extends Body {
  vx: number;
  vy: number;
}

/**
 * Where a pin shows while the pointer pulls it `(rx, ry)` from its true spot:
 * the same direction, its length on the rubber band, so it follows the pointer
 * near home and stiffens towards `max` without reaching it.
 */
export function pullOffset(rx: number, ry: number, max = REEL_MAX_PULL_PX): { x: number; y: number } {
  const d = Math.hypot(rx, ry);
  if (d === 0) return { x: 0, y: 0 };
  const k = rubberBand(d, max) / d;
  return { x: rx * k, y: ry * k };
}

/**
 * The fling a released pin carries, px/ms: its offset's slope over the recent
 * samples (`[ms, x, y]`, oldest first), then bled off by the coin's friction for
 * every ms the pointer sat still before letting go, so a pause kills the throw.
 */
export function flingVelocity(samples: [number, number, number][], releasedAt: number): { vx: number; vy: number } {
  if (samples.length < 2) return { vx: 0, vy: 0 };
  const [t0, x0, y0] = samples[0];
  const [t1, x1, y1] = samples[samples.length - 1];
  const dt = t1 - t0;
  if (dt <= 0) return { vx: 0, vy: 0 };
  const decay = Math.exp(-COIN_FRICTION * Math.max(0, releasedAt - t1));
  return { vx: ((x1 - x0) / dt) * decay, vy: ((y1 - y0) / dt) * decay };
}

const clampShove = (v: number) => Math.max(-MAX_SHOVE_PX_MS, Math.min(MAX_SHOVE_PX_MS, v));

/**
 * One frame. Every pin but the gripped one springs towards its true spot on the
 * coin spring; then overlapping pins shove each other apart, the gripped one
 * giving no ground. A shoved pin's velocity becomes its net movement over the
 * frame, so a shove carries into the next one and a pin held off home by a
 * neighbour comes to rest there. Mutates `bodies`; returns whether anything is
 * still moving.
 */
export function settleStep(bodies: PinBody[], dtMs: number, gripped: string | null, minDist = REEL_PIN_MIN_DIST_PX): boolean {
  const start = new Map<string, { x: number; y: number }>();
  const sprung = new Map<string, { x: number; y: number }>();
  for (const b of bodies) {
    if (b.key === gripped) continue;
    start.set(b.key, { x: b.ox, y: b.oy });
    const sx = springStep(b.ox, b.vx, dtMs);
    const sy = springStep(b.oy, b.vy, dtMs);
    b.ox = sx.x;
    b.oy = sy.x;
    b.vx = sx.v;
    b.vy = sy.v;
    sprung.set(b.key, { x: b.ox, y: b.oy });
  }
  collideStep(bodies, minDist, gripped);
  let moving = gripped !== null;
  for (const b of bodies) {
    const was = start.get(b.key);
    const after = sprung.get(b.key);
    if (!was || !after) continue;
    const shoved = b.ox !== after.x || b.oy !== after.y;
    if (shoved && dtMs > 0) {
      b.vx = clampShove((b.ox - was.x) / dtMs);
      b.vy = clampShove((b.oy - was.y) / dtMs);
    }
    if (Math.hypot(b.vx, b.vy) > REST_PX_MS || (!shoved && Math.hypot(b.ox, b.oy) > REST_OFFSET_PX)) moving = true;
  }
  return moving;
}

/**
 * Reduced motion: no spring and no wobble. Every free pin snaps to its true
 * spot, then overlaps are pushed apart until none is left (or it stops
 * improving), all in one go.
 */
export function snapToRest(bodies: PinBody[], gripped: string | null, minDist = REEL_PIN_MIN_DIST_PX): void {
  for (const b of bodies) {
    b.vx = 0;
    b.vy = 0;
    if (b.key === gripped) continue;
    b.ox = 0;
    b.oy = 0;
  }
  for (let i = 0; i < 50 && collideStep(bodies, minDist, gripped) > 0.01; i++);
}

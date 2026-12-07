/**
 * Screen-space layout for the reel layer (Track M). Pure functions over pixel
 * coordinates, so the map layer only projects and draws.
 */

export interface ScreenPoint {
  key: string;
  x: number;
  y: number;
  /** Heavier points seed clusters first (a place in several reels, say). */
  weight?: number;
}

export interface PinCluster {
  /** The seed every member is within `radius` of. */
  seed: { x: number; y: number };
  /** Where the count is drawn: the members' centroid. */
  x: number;
  y: number;
  members: ScreenPoint[];
}

/**
 * Leader clustering: points in weight order (then key, so the result never
 * depends on input order) join the nearest seed within `radius`, else seed a
 * new cluster. Seeds don't move, so every member stays within `radius` of its
 * seed and no two seeds are closer than `radius`.
 */
export function cluster(points: ScreenPoint[], radius: number): PinCluster[] {
  const ordered = [...points].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const clusters: PinCluster[] = [];
  for (const p of ordered) {
    let best: PinCluster | null = null;
    let bestD = radius;
    for (const c of clusters) {
      const d = Math.hypot(c.seed.x - p.x, c.seed.y - p.y);
      if (d < bestD) { bestD = d; best = c; }
    }
    if (best) best.members.push(p);
    else clusters.push({ seed: { x: p.x, y: p.y }, x: p.x, y: p.y, members: [p] });
  }
  for (const c of clusters) {
    c.x = c.members.reduce((s, m) => s + m.x, 0) / c.members.length;
    c.y = c.members.reduce((s, m) => s + m.y, 0) / c.members.length;
  }
  return clusters;
}

export interface Fan {
  /** Where each member is drawn while the count is open. */
  slots: Map<string, { x: number; y: number }>;
  /** The outer ring's radius, for the clear circle around it. */
  radius: number;
}

const bearing = (cx: number, cy: number, p: { x: number; y: number }) => Math.atan2(p.y - cy, p.x - cx);

/**
 * Opens a count into rings around (cx, cy), neighbours `gap` px apart on each ring.
 * Members keep their bearing order and the ring starts at the first member's
 * bearing, so every pin moves outward in roughly its own direction and, for
 * up to 12 members, no two leader lines cross. Past 12 a second ring holds 60%.
 */
export function fanSlots(cx: number, cy: number, members: ScreenPoint[], gap: number): Fan {
  const n = members.length;
  const ordered = [...members].sort((a, b) => bearing(cx, cy, a) - bearing(cx, cy, b));
  const slots = new Map<string, { x: number; y: number }>();
  if (n === 0) return { slots, radius: 0 };
  const start = bearing(cx, cy, ordered[0]);
  // Neighbours on a ring sit `gap` apart in a straight line (the chord), not just along the arc.
  const ringRadius = (count: number) => Math.max(44, count > 1 ? gap / (2 * Math.sin(Math.PI / count)) : 0);
  const place = (list: ScreenPoint[], r: number, offset: number) =>
    list.forEach((m, i) => {
      const a = start + ((i + offset) * 2 * Math.PI) / list.length;
      slots.set(m.key, { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    });
  if (n <= 12) {
    const r = ringRadius(n);
    place(ordered, r, 0);
    return { slots, radius: r };
  }
  const inner = ordered.filter((_, i) => i % 5 < 2); // 40%, spread evenly through the order
  const outer = ordered.filter((_, i) => i % 5 >= 2);
  const r1 = ringRadius(inner.length);
  const r2 = Math.max(r1 + gap, ringRadius(outer.length));
  place(inner, r1, 0);
  place(outer, r2, 0.5);
  return { slots, radius: r2 };
}

/**
 * "Make room": neighbours inside the clear circle step radially outward to
 * `clear + pad` plus a quarter of where they were, so their relative order
 * survives and none is left inside `clear`. Returns only the moved points.
 */
export function makeRoom(cx: number, cy: number, clear: number, others: ScreenPoint[], pad = 14): Map<string, { x: number; y: number }> {
  const moved = new Map<string, { x: number; y: number }>();
  for (const p of others) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const d = Math.hypot(dx, dy);
    if (d >= clear + pad) continue;
    const [ux, uy] = d > 0.01 ? [dx / d, dy / d] : [1, 0];
    const to = clear + pad + d * 0.25;
    moved.set(p.key, { x: cx + ux * to, y: cy + uy * to });
  }
  return moved;
}

export interface Body {
  key: string;
  /** Resting spot on screen. */
  ax: number;
  ay: number;
  /** Current offset from it. */
  ox: number;
  oy: number;
}

/**
 * One frame of positional collision: overlapping bodies are pushed apart along
 * the line between them, half each, except that the gripped body gives no
 * ground. Returns the largest overlap left, so callers can stop once it's ~0.
 */
export function collideStep(bodies: Body[], minDist: number, gripped: string | null = null, iterations = 4): number {
  let worst = 0;
  for (let it = 0; it < iterations; it++) {
    worst = 0;
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        let dx = b.ax + b.ox - (a.ax + a.ox);
        let dy = b.ay + b.oy - (a.ay + a.oy);
        if (Math.abs(dx) >= minDist || Math.abs(dy) >= minDist) continue;
        let d = Math.hypot(dx, dy);
        if (d >= minDist) continue;
        if (d < 0.01) {
          // Coincident (two places in one building): split along a fixed, pair-specific angle.
          const angle = ((i * 7 + j * 13) % 628) / 100;
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          d = 1;
        }
        const overlap = minDist - Math.min(d, minDist);
        worst = Math.max(worst, overlap);
        const share = a.key === gripped ? 0 : b.key === gripped ? 1 : 0.5;
        if (a.key === gripped && b.key === gripped) continue;
        const ux = dx / d;
        const uy = dy / d;
        a.ox -= ux * overlap * share;
        a.oy -= uy * overlap * share;
        b.ox += ux * overlap * (1 - share);
        b.oy += uy * overlap * (1 - share);
      }
    }
    if (worst === 0) break;
  }
  return worst;
}

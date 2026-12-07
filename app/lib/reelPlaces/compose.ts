import { cluster, fanSlots, makeRoom, type PinCluster, type ScreenPoint } from "./layout";

/** At this map zoom and closer every place shows as its own pin (M4 adds drag and collision there). */
export const REEL_STREET_ZOOM = 15;
/** Below this zoom the territory hatching shows in full; it fades out by street zoom (M6). */
export const REEL_TERRITORY_ZOOM = 13;

/** How strongly the territory hatching shows at a zoom: whole below 13, gone by street zoom, linear between. */
export function territoryOpacity(zoom: number): number {
  return Math.min(1, Math.max(0, (REEL_STREET_ZOOM - zoom) / (REEL_STREET_ZOOM - REEL_TERRITORY_ZOOM)));
}

/** Pins closer than this on screen merge into a count below street zoom: room for a 44px count and its ring. */
export const REEL_CLUSTER_RADIUS_PX = 56;
/** Spacing between pins along an opened count's ring: a full 44px hit area each, so neighbours on the ring don't overlap. */
export const REEL_FAN_GAP_PX = 44;
/** Room between the ring and the neighbours it pushes aside. */
export const REEL_CLEAR_PAD_PX = 30;

export interface ComposedCount {
  /** Stable id: the members' keys, sorted and joined. Opening a count stores this. */
  id: string;
  x: number;
  y: number;
  members: ScreenPoint[];
}

export interface ComposedFan {
  id: string;
  x: number;
  y: number;
  /** Members at their ring slots, with where they really are (for leader lines). */
  pins: { key: string; x: number; y: number; fromX: number; fromY: number }[];
  /** Neighbours stay outside this circle while the count is open. */
  clear: number;
}

export interface ComposedLayer {
  /** Places drawn as single pins, at their drawn position (moved when a fan pushed them). */
  singles: { key: string; x: number; y: number; pushed: boolean; fromX: number; fromY: number }[];
  counts: (ComposedCount & { pushed: boolean; fromX: number; fromY: number })[];
  fan: ComposedFan | null;
}

export const countId = (members: ScreenPoint[]) => members.map((m) => m.key).sort().join("|");

/**
 * What the reel layer draws for one camera position. Below street zoom nearby
 * pins merge into counts; at street zoom every place is a single. If `openId`
 * names a count, its members open on a ring ("make room") and every other pin
 * and count inside the ring's clear circle steps outward. An `openId` that no
 * longer matches a count (the camera moved) opens nothing.
 */
export function composeReelLayer(points: ScreenPoint[], zoom: number, openId: string | null): ComposedLayer {
  const groups: PinCluster[] = zoom >= REEL_STREET_ZOOM
    ? points.map((p) => ({ seed: { x: p.x, y: p.y }, x: p.x, y: p.y, members: [p] }))
    : cluster(points, REEL_CLUSTER_RADIUS_PX);

  const open = openId ? groups.find((g) => g.members.length > 1 && countId(g.members) === openId) ?? null : null;
  let fan: ComposedFan | null = null;
  let moved = new Map<string, { x: number; y: number }>();
  if (open) {
    const { slots, radius } = fanSlots(open.x, open.y, open.members, REEL_FAN_GAP_PX);
    const clear = radius + REEL_CLEAR_PAD_PX;
    fan = {
      id: countId(open.members),
      x: open.x,
      y: open.y,
      clear,
      pins: open.members.map((m) => ({ key: m.key, ...slots.get(m.key)!, fromX: m.x, fromY: m.y })),
    };
    const others = groups.filter((g) => g !== open).map((g) => ({ key: countId(g.members), x: g.x, y: g.y }));
    moved = makeRoom(open.x, open.y, clear, others);
  }

  const singles: ComposedLayer["singles"] = [];
  const counts: ComposedLayer["counts"] = [];
  for (const g of groups) {
    if (g === open) continue;
    const id = countId(g.members);
    const to = moved.get(id);
    const at = { x: to?.x ?? g.x, y: to?.y ?? g.y, pushed: Boolean(to), fromX: g.x, fromY: g.y };
    if (g.members.length === 1) singles.push({ key: g.members[0].key, ...at });
    else counts.push({ id, members: g.members, ...at });
  }
  return { singles, counts, fan };
}

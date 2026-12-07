import type * as maplibregl from "maplibre-gl";
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { REEL_CATEGORIES, REEL_TERRITORIES } from "../lib/reelPlaces/categories";
import { composeReelLayer, REEL_STREET_ZOOM, territoryOpacity } from "../lib/reelPlaces/compose";
import { flingVelocity, type PinBody, pullOffset, REEL_DRAG_SLOP_PX, settleStep, snapToRest } from "../lib/reelPlaces/drag";
import type { ScreenPoint } from "../lib/reelPlaces/layout";
import { loadReelPlaces, loadReelTerritories } from "../lib/reelPlaces/load";
import type { ReelDataset, ReelPlace, ReelTerritories } from "../lib/reelPlaces/types";
import { HatchDefs } from "./ReelHatch";
import ReelKey from "./ReelKey";

interface ReelLayerProps {
  mapRef: React.MutableRefObject<maplibregl.Map | null>;
  /** The map has reported ready (page.tsx: `mapCenter !== null`). */
  ready: boolean;
  selectedKey: string | null;
  /** A pin was chosen: page.tsx opens its entry in the panel. */
  onSelect: (key: string) => void;
  /** `uiHidden`: the pins stay (they have their own switch), the hover preview goes. */
  hidePeek?: boolean;
}

/**
 * A post type's ink on the map. Sights is the ink role, which follows the UI theme;
 * over the map it takes the basemap's route ink and casing instead (R4b), like the
 * route and stops do.
 */
function mapInks(cat: ReelPlace["cat"]): { fill: string; ink: string } {
  if (cat === "sight") return { fill: "var(--color-map-route)", ink: "var(--color-map-casing)" };
  const style = REEL_CATEGORIES[cat];
  return { fill: style.fill, ink: style.ink };
}

/** Off-screen margin kept projected, so pins slide in at the edges rather than pop. */
const EDGE_PX = 60;
/** A pin pushed or pulled at least this far from its true spot shows a leader back to it. */
const LEADER_PX = 8;

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

type Motion = { ox: number; oy: number; vx: number; vy: number };
interface Drag {
  key: string;
  pointerId: number;
  /** Pointer and offset where the press started. */
  x: number;
  y: number;
  ox: number;
  oy: number;
  /** Past the slop: a drag, which must never open the entry. */
  dragged: boolean;
  /** Recent `[ms, x, y]` offsets, for the fling. */
  samples: [number, number, number][];
}

/**
 * Street-zoom physics (M4): every pin is tethered to its true spot. A pin can be
 * dragged out on a rubber band, shoving its neighbours aside, and when let go it
 * springs home with the fling it was thrown with, on the transit coin's spring.
 * Pins never overlap at rest. Offsets are screen px; reduced motion snaps
 * instead of springing. `anchors` is null below street zoom, which resets it all.
 */
function usePinPhysics(anchors: { key: string; x: number; y: number }[] | null) {
  const motion = useRef(new Map<string, Motion>());
  const anchorsRef = useRef(anchors);
  anchorsRef.current = anchors;
  const drag = useRef<Drag | null>(null);
  const swallowClick = useRef<string | null>(null);
  const raf = useRef(0);
  const [gripped, setGripped] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const wake = useCallback(() => {
    if (raf.current) return;
    let last = performance.now();
    const step = (now: number) => {
      raf.current = 0;
      const list = anchorsRef.current;
      if (!list) return;
      const dt = Math.min(32, Math.max(1, now - last));
      last = now;
      const held = drag.current?.dragged ? drag.current.key : null;
      const bodies: PinBody[] = list.map((a) => {
        const m = motion.current.get(a.key);
        return { key: a.key, ax: a.x, ay: a.y, ox: m?.ox ?? 0, oy: m?.oy ?? 0, vx: m?.vx ?? 0, vy: m?.vy ?? 0 };
      });
      let busy = false;
      if (prefersReducedMotion()) snapToRest(bodies, held);
      else busy = settleStep(bodies, dt, held);
      const next = new Map<string, Motion>();
      for (const b of bodies) if (b.ox || b.oy || b.vx || b.vy) next.set(b.key, { ox: b.ox, oy: b.oy, vx: b.vx, vy: b.vy });
      motion.current = next;
      setTick((t) => t + 1);
      if (busy) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }, []);

  // The camera moved (or street zoom began): let pins that now overlap shove apart. Below street zoom, forget it all.
  useEffect(() => {
    if (anchors) {
      wake();
      return;
    }
    motion.current = new Map();
    drag.current = null;
    setGripped(null);
  }, [anchors, wake]);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const offset = (key: string) => motion.current.get(key) ?? null;

  const handlers = (key: string, onGrip: () => void) =>
    anchors
      ? {
          onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
            // One pin at a time: a second finger landing mid-drag must not orphan the first pin's grip.
            if (event.button !== 0 || drag.current) return;
            swallowClick.current = null;
            const m = motion.current.get(key);
            drag.current = { key, pointerId: event.pointerId, x: event.clientX, y: event.clientY, ox: m?.ox ?? 0, oy: m?.oy ?? 0, dragged: false, samples: [] };
            event.currentTarget.setPointerCapture?.(event.pointerId);
          },
          onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => {
            const d = drag.current;
            if (!d || d.key !== key || d.pointerId !== event.pointerId) return;
            const dx = event.clientX - d.x;
            const dy = event.clientY - d.y;
            if (!d.dragged) {
              if (Math.hypot(dx, dy) < REEL_DRAG_SLOP_PX) return;
              d.dragged = true;
              setGripped(key);
              onGrip();
            }
            const p = pullOffset(d.ox + dx, d.oy + dy);
            motion.current.set(key, { ox: p.x, oy: p.y, vx: 0, vy: 0 });
            d.samples.push([performance.now(), p.x, p.y]);
            if (d.samples.length > 6) d.samples.shift();
            wake();
          },
          onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => {
            const d = drag.current;
            if (!d || d.key !== key || d.pointerId !== event.pointerId) return;
            drag.current = null;
            if (!d.dragged) return;
            // A drag never opens the entry: the click that follows this release is swallowed.
            swallowClick.current = key;
            const m = motion.current.get(key);
            if (m && event.type === "pointerup") motion.current.set(key, { ...m, ...flingVelocity(d.samples, performance.now()) });
            setGripped(null);
            wake();
          },
        }
      : {};

  /** True if this click ends a drag and must not open the entry. */
  const claimClick = (key: string) => {
    if (swallowClick.current !== key) return false;
    swallowClick.current = null;
    return true;
  };

  return { offset, handlers, claimClick, gripped };
}

/**
 * Track M's map layer: the saved reel places as guidebook pins, drawn as a DOM
 * overlay over the map (never into the canvas, so shadow sampling is untouched).
 * Below street zoom nearby pins merge into counts; tapping a count opens it on a
 * ring and its neighbours make room. Hover shows a read-only preview that leaves
 * with the pointer; a tap opens the entry.
 */
export default function ReelLayer({ mapRef, ready, selectedKey, onSelect, hidePeek = false }: ReelLayerProps) {
  const [data, setData] = useState<ReelDataset | null>(null);
  const [frame, setFrame] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [territories, setTerritories] = useState<ReelTerritories | null>(null);
  // Territory hatching shows only zoomed out, so its outlines load the first time the layer is drawn below street zoom.
  const [wantTerritories, setWantTerritories] = useState(false);

  useEffect(() => {
    let live = true;
    loadReelPlaces().then((d) => live && setData(d), () => {});
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!wantTerritories) return;
    let live = true;
    loadReelTerritories().then((t) => live && setTerritories(t), () => {});
    return () => {
      live = false;
    };
  }, [wantTerritories]);

  // Redraw with the camera, at most once a frame. A move the user starts closes an open count.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    let raf = 0;
    const redraw = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setFrame((f) => f + 1);
      });
    };
    const userMove = (event: { originalEvent?: unknown }) => {
      // A pin can merge into a count under a still pointer, which never fires its pointerleave.
      setHoverKey(null);
      if (event.originalEvent) setOpenId(null);
    };
    const close = () => setOpenId(null);
    map.on("move", redraw);
    map.on("resize", redraw);
    map.on("movestart", userMove);
    map.on("click", close);
    redraw();
    return () => {
      map.off("move", redraw);
      map.off("resize", redraw);
      map.off("movestart", userMove);
      map.off("click", close);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [ready, mapRef]);

  useEffect(() => {
    if (!openId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId]);

  const map = mapRef.current;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `frame` is the camera's redraw signal for the ref
  const view = useMemo(() => {
    if (!map || !data || !ready) return null;
    const canvas = map.getCanvas();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const points: ScreenPoint[] = [];
    const at = new Map<string, { x: number; y: number }>();
    for (const p of Object.values(data.places)) {
      const { x, y } = map.project([p.lng, p.lat]);
      at.set(p.key, { x, y });
      if (x < -EDGE_PX || y < -EDGE_PX || x > w + EDGE_PX || y > h + EDGE_PX) continue;
      points.push({ key: p.key, x, y, weight: p.reels.length });
    }
    const zoom = map.getZoom();
    const fade = territoryOpacity(zoom);
    // Each territory's land, projected with the camera; nothing once street zoom has faded it out.
    const hatch =
      fade > 0 && territories
        ? territories.features.map((f) => ({
            key: REEL_TERRITORIES[f.properties.region].key,
            d: f.geometry.coordinates
              .flatMap((polygon) =>
                polygon.map((ring) => `M${ring.map(([lng, lat]) => { const q = map.project([lng, lat]); return `${q.x.toFixed(1)},${q.y.toFixed(1)}`; }).join("L")}Z`),
              )
              .join(""),
          }))
        : [];
    const anchor = map.project([114.1, 22.3]);
    return { at, layer: composeReelLayer(points, zoom, openId), w, fade, hatch, anchor };
  }, [map, data, ready, frame, openId, territories]);

  const zoomedOut = view !== null && view.fade > 0;
  useEffect(() => {
    if (zoomedOut) setWantTerritories(true);
  }, [zoomedOut]);

  const street = view !== null && map !== null && map.getZoom() >= REEL_STREET_ZOOM;
  const physics = usePinPhysics(street && view ? view.layer.singles : null);

  if (!view || !data) return null;
  const { layer, at, w, fade, hatch, anchor } = view;

  // Street-zoom singles drawn where the physics has them (dragged, shoved or springing home).
  const singles = layer.singles.map((s) => {
    const o = physics.offset(s.key);
    return o ? { ...s, x: s.x + o.ox, y: s.y + o.oy, homeX: s.x, homeY: s.y } : { ...s, homeX: s.x, homeY: s.y };
  });

  const drawnAt = new Map<string, { x: number; y: number }>();
  for (const s of singles) drawnAt.set(s.key, s);
  for (const p of layer.fan?.pins ?? []) drawnAt.set(p.key, p);
  for (const c of layer.counts) for (const m of c.members) drawnAt.set(m.key, c);

  // Dotted threads from the selected place to the other places its reels name, wherever each is drawn.
  const threads = selectedKey
    ? data.places[selectedKey]?.reels.flatMap((n) => {
        const reel = data.reels.find((r) => r.n === n);
        if (!reel || reel.places.length < 2) return [];
        return [reel.places.map((k) => drawnAt.get(k) ?? at.get(k)).filter((q): q is { x: number; y: number } => Boolean(q))];
      }) ?? []
    : [];
  const peek = !hidePeek && hoverKey && !physics.gripped ? data.places[hoverKey] : null;
  const peekAt = hoverKey ? drawnAt.get(hoverKey) : undefined;

  return (
    <div className="umbra-reel-layer">
      <svg className="umbra-reel-layer__ink" aria-hidden="true">
        <HatchDefs prefix="reel-hatch" origin={anchor} />
        {/* Territory hatching, under everything the layer draws, gone by street zoom (M6). */}
        {hatch.length > 0 && (
          <g className="umbra-reel-territories" style={{ opacity: fade }}>
            {hatch.map((t) => (
              <path key={t.key} d={t.d} fill={`url(#reel-hatch-${t.key})`} fillRule="evenodd" />
            ))}
          </g>
        )}
        {threads.map((pts, i) => (
          <polyline key={`t${i}`} className="umbra-reel-thread" points={pts.map((q) => `${q.x},${q.y}`).join(" ")} />
        ))}
        {layer.fan && (
          <>
            <circle className="umbra-reel-clear" cx={layer.fan.x} cy={layer.fan.y} r={layer.fan.clear} />
            {layer.fan.pins.map((p) => (
              <g key={p.key}>
                <line className="umbra-reel-leader" x1={p.fromX} y1={p.fromY} x2={p.x} y2={p.y} />
                <circle className="umbra-reel-foot" cx={p.fromX} cy={p.fromY} r={3} />
              </g>
            ))}
          </>
        )}
        {[...layer.singles, ...layer.counts].filter((s) => s.pushed).map((s) => (
          <line key={`m${"key" in s ? s.key : s.id}`} className="umbra-reel-leader umbra-reel-leader--soft" x1={s.fromX} y1={s.fromY} x2={s.x} y2={s.y} />
        ))}
        {singles.filter((s) => Math.hypot(s.x - s.homeX, s.y - s.homeY) >= LEADER_PX).map((s) => (
          <g key={`h${s.key}`}>
            <line className="umbra-reel-leader" x1={s.homeX} y1={s.homeY} x2={s.x} y2={s.y} />
            <circle className="umbra-reel-foot" cx={s.homeX} cy={s.homeY} r={2.5} />
          </g>
        ))}
      </svg>

      {layer.counts.map((c) => (
        <button
          key={c.id}
          type="button"
          tabIndex={-1}
          className="umbra-reel-count"
          style={{ left: c.x, top: c.y, "--ring": ring(c.members.map((m) => data.places[m.key])) } as CSSProperties}
          aria-label={`${c.members.length} saved places here. Open to spread them out`}
          onClick={(event) => {
            event.stopPropagation();
            setHoverKey(null);
            setOpenId(c.id);
          }}
        >
          <span>{c.members.length}</span>
        </button>
      ))}

      {singles.map((s) => (
        <Pin
          key={s.key}
          place={data.places[s.key]}
          x={s.x}
          y={s.y}
          selected={s.key === selectedKey}
          onSelect={(key) => {
            if (!physics.claimClick(key)) onSelect(key);
          }}
          onHover={setHoverKey}
          draggable={street}
          gripped={physics.gripped === s.key}
          {...physics.handlers(s.key, () => setHoverKey(null))}
        />
      ))}
      {layer.fan?.pins.map((p, i) => (
        <Pin key={p.key} place={data.places[p.key]} x={p.x} y={p.y} selected={p.key === selectedKey} onSelect={onSelect} onHover={setHoverKey} fanIndex={i} />
      ))}

      {layer.fan && (
        <button
          type="button"
          tabIndex={-1}
          className="umbra-reel-zoom"
          style={{ left: layer.fan.x, top: layer.fan.y + layer.fan.clear + 8 }}
          onClick={(event) => {
            event.stopPropagation();
            const members = layer.fan?.pins.map((p) => data.places[p.key]) ?? [];
            zoomToSeparate(map, members);
            setOpenId(null);
          }}
        >
          Zoom here
        </button>
      )}

      {peek && peekAt && (
        <div className="umbra-reel-peek" style={peekAt.x > w - 280 ? { right: w - peekAt.x + 28, top: peekAt.y } : { left: peekAt.x + 28, top: peekAt.y }} aria-hidden="true">
          <span className="umbra-kicker">{REEL_CATEGORIES[peek.cat].label} · {peek.hood}</span>
          <strong className="umbra-reel-peek__name">{peek.name}</strong>
          <span className="umbra-reel-peek__hint">Click for the entry</span>
        </div>
      )}

      <div className="umbra-reel-corner">
        <p className="umbra-reel-credit">
          {hatch.length > 0 ? (
            <>
              Places and coastline © OpenStreetMap contributors
              <br />
              Districts: Home Affairs Department, HKSAR Government (DATA.GOV.HK)
            </>
          ) : (
            "Places © OpenStreetMap contributors"
          )}
        </p>
        {!hidePeek && <ReelKey />}
      </div>
    </div>
  );
}

type PinPointerHandlers = Partial<Record<"onPointerDown" | "onPointerMove" | "onPointerUp", (event: ReactPointerEvent<HTMLButtonElement>) => void>>;

function Pin({ place, x, y, selected, onSelect, onHover, fanIndex, draggable = false, gripped = false, onPointerDown, onPointerMove, onPointerUp }: {
  place: ReelPlace;
  x: number;
  y: number;
  selected: boolean;
  onSelect: (key: string) => void;
  onHover: (key: string | null) => void;
  fanIndex?: number;
  draggable?: boolean;
  gripped?: boolean;
} & PinPointerHandlers) {
  const style = REEL_CATEGORIES[place.cat];
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`umbra-reel-pin${selected ? " is-selected" : ""}${fanIndex !== undefined ? " umbra-stamp" : ""}${draggable ? " is-draggable" : ""}${gripped ? " is-gripped" : ""}`}
      // Placed with `translate`, not `transform`, so the grip swell's and the stamp's `scale` never multiplies the offset.
      style={{ translate: `${x}px ${y}px`, animationDelay: fanIndex !== undefined ? `${fanIndex * 18}ms` : undefined } as CSSProperties}
      aria-label={`${place.name}, ${style.label}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") onHover(place.key);
      }}
      onPointerLeave={() => onHover(null)}
      onClick={(event) => {
        event.stopPropagation();
        onHover(null);
        onSelect(place.key);
      }}
    >
      <span
        className={`umbra-reel-bullet umbra-reel-pin__dot${place.prec === "area" ? " umbra-reel-bullet--area" : ""}`}
        style={{ "--reel-fill": mapInks(place.cat).fill, "--reel-ink": mapInks(place.cat).ink } as CSSProperties}
      >
        {style.letter}
      </span>
    </button>
  );
}

/** A count's ring: each post type's share of its members, in its ink. */
function ring(places: ReelPlace[]): string {
  const counts = new Map<string, number>();
  for (const p of places) counts.set(mapInks(p.cat).fill, (counts.get(mapInks(p.cat).fill) ?? 0) + 1);
  let from = 0;
  const stops = [...counts.entries()].map(([fill, n]) => {
    const to = from + (n / places.length) * 360;
    const stop = `${fill} ${from}deg ${to}deg`;
    from = to;
    return stop;
  });
  return `conic-gradient(${stops.join(", ")})`;
}

/** Zooms just far enough for a count's members to come apart (or to the street if they share a building). */
function zoomToSeparate(map: maplibregl.Map | null, places: ReelPlace[]) {
  if (!map || places.length === 0) return;
  const lngs = places.map((p) => p.lng);
  const lats = places.map((p) => p.lat);
  const reduceMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  map.fitBounds(
    [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
    { padding: 120, maxZoom: 18, duration: reduceMotion ? 0 : 500 },
  );
}

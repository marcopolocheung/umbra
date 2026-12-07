import type * as maplibregl from "maplibre-gl";
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { REEL_CATEGORIES } from "../lib/reelPlaces/categories";
import { composeReelLayer } from "../lib/reelPlaces/compose";
import type { ScreenPoint } from "../lib/reelPlaces/layout";
import { loadReelPlaces } from "../lib/reelPlaces/load";
import type { ReelDataset, ReelPlace } from "../lib/reelPlaces/types";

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

  useEffect(() => {
    let live = true;
    loadReelPlaces().then((d) => live && setData(d), () => {});
    return () => {
      live = false;
    };
  }, []);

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
    return { at, layer: composeReelLayer(points, map.getZoom(), openId), w };
  }, [map, data, ready, frame, openId]);

  if (!view || !data) return null;
  const { layer, at, w } = view;

  const drawnAt = new Map<string, { x: number; y: number }>();
  for (const s of layer.singles) drawnAt.set(s.key, s);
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
  const peek = !hidePeek && hoverKey ? data.places[hoverKey] : null;
  const peekAt = hoverKey ? drawnAt.get(hoverKey) : undefined;

  return (
    <div className="umbra-reel-layer">
      <svg className="umbra-reel-layer__ink" aria-hidden="true">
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

      {layer.singles.map((s) => (
        <Pin key={s.key} place={data.places[s.key]} x={s.x} y={s.y} selected={s.key === selectedKey} onSelect={onSelect} onHover={setHoverKey} />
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

      <p className="umbra-reel-credit">Places © OpenStreetMap contributors</p>
    </div>
  );
}

function Pin({ place, x, y, selected, onSelect, onHover, fanIndex }: {
  place: ReelPlace;
  x: number;
  y: number;
  selected: boolean;
  onSelect: (key: string) => void;
  onHover: (key: string | null) => void;
  fanIndex?: number;
}) {
  const style = REEL_CATEGORIES[place.cat];
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`umbra-reel-pin${selected ? " is-selected" : ""}${fanIndex !== undefined ? " umbra-stamp" : ""}`}
      style={{ left: x, top: y, animationDelay: fanIndex !== undefined ? `${fanIndex * 18}ms` : undefined } as CSSProperties}
      aria-label={`${place.name}, ${style.label}`}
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

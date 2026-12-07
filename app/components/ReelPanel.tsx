import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReelPanelView } from "../hooks/useReelPlaces";
import { CITIES } from "../lib/city/registry";
import { REEL_CATEGORIES, REEL_TERRITORIES } from "../lib/reelPlaces/categories";
import { loadReelPlaces } from "../lib/reelPlaces/load";
import type { Reel, ReelDataset, ReelPlace, ReelRegion } from "../lib/reelPlaces/types";
import { HatchDefs } from "./ReelHatch";
import Kicker from "./ui/Kicker";

export interface ReelViewBounds { south: number; west: number; north: number; east: number }

interface ReelPanelProps {
  selectedKey: string | null;
  view: ReelPanelView;
  onViewChange: (view: ReelPanelView) => void;
  /** Opens a place's entry (and flies the map to it); `null` returns to the directory. */
  onSelect: (key: string | null) => void;
  onFlyTo: (place: ReelPlace) => void;
  query: string;
  onQueryChange: (query: string) => void;
  inViewOnly: boolean;
  onInViewOnlyChange: (on: boolean) => void;
  /** The map's visible bounds, when "only what's in view" needs them. */
  viewBounds: ReelViewBounds | null;
  /** `[lat, lng]`, as `useShadowTime` holds it. */
  mapCenter: [number, number] | null;
  onGoToCity: () => void;
  onDirections: (place: ReelPlace) => void;
  /** Present only while directions are open: adds the place as a via stop. */
  onAddStop?: (place: ReelPlace) => void;
  /** Phone sheet only: leaves the panel. Desktop leaves through the SideNav tabs. */
  onClose?: () => void;
}

const REGIONS: { name: ReelRegion; n: number }[] = [
  { name: "Hong Kong Island", n: 1 },
  { name: "Kowloon", n: 2 },
  { name: "New Territories", n: 3 },
  { name: "Lantau & Islands", n: 4 },
];

const fmtMinutes = (m: number) => (m >= 120 ? `${(m / 60).toFixed(m % 60 ? 1 : 0)} hrs` : `${m} min`);

export function precisionCaption(p: ReelPlace): string {
  if (p.prec === "area") return "Neighbourhood only: the video gives no address.";
  if (p.prec === "street") return "On this street or estate; the exact unit isn't given.";
  return p.geo === "osm" ? "Building-level address, matched with OpenStreetMap." : "Building-level address, placed by hand.";
}

/** The video's embed page. Instagram serves it for both /reel/ and /p/ links. */
export function embedUrl(url: string): string {
  return `${url.replace(/\/?$/, "/")}embed/`;
}

function inBounds(p: ReelPlace, b: ReelViewBounds) {
  return p.lat >= b.south && p.lat <= b.north && p.lng >= b.west && p.lng <= b.east;
}

/**
 * Track M's panel: a guidebook Directory of the saved reel places and the
 * Entry for one of them. It replaces the sidebar's content (desktop) or the
 * sheet's (phone); choosing it never changes the trip phase, so a drawn route
 * stays. The dataset is a lazy chunk fetched on first open.
 */
export default function ReelPanel(props: ReelPanelProps) {
  const { selectedKey, view, onViewChange } = props;
  const [data, setData] = useState<ReelDataset | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailed(false);
    loadReelPlaces().then(
      (d) => live && setData(d),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  const place = data && selectedKey ? data.places[selectedKey] ?? null : null;
  const showEntry = view === "entry" && place !== null;

  // A new entry or tab starts at its top, not at the directory's scroll position.
  const rootRef = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll on what the panel shows, not on each render
  useEffect(() => {
    rootRef.current?.scrollIntoView?.({ block: "start" });
  }, [showEntry, selectedKey]);

  const tabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    if (place) onViewChange(view === "entry" ? "directory" : "entry");
  };

  return (
    <section ref={rootRef} className="flex scroll-mt-2 flex-col gap-3 pb-6" style={{ color: "var(--color-ink)" }} aria-label="Saved reels">
      {props.onClose && (
        <button
          type="button"
          onClick={props.onClose}
          className="-ml-2 flex min-h-11 items-center gap-1 self-start px-2 font-semibold hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current"
          style={{ fontSize: "var(--text-small)" }}
        >
          <span className="material-symbols-outlined text-lg" aria-hidden="true">chevron_left</span>
          Back to the trip
        </button>
      )}

      <div role="tablist" aria-label="Saved reels" data-directions-section="Reels" className="grid grid-cols-2 border-2 border-ink" style={{ fontFamily: "var(--font-label)", fontSize: "var(--text-caption)" }}>
        {(["directory", "entry"] as const).map((tab) => {
          const selected = tab === "entry" ? showEntry : !showEntry;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              id={`reel-tab-${tab}`}
              aria-selected={selected}
              aria-controls={`reel-panel-${tab}`}
              tabIndex={selected ? 0 : -1}
              disabled={tab === "entry" && !place}
              onClick={() => onViewChange(tab)}
              onKeyDown={tabKey}
              className={`min-h-11 px-3 font-extrabold uppercase tracking-wider focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-current disabled:cursor-not-allowed ${selected ? "bg-ink text-on-ink" : "bg-panel text-ink hover:bg-ground disabled:text-ink-muted"}`}
            >
              {tab === "directory" ? "Directory" : place ? "Entry" : "Pick a place"}
            </button>
          );
        })}
      </div>

      {failed ? (
        <div className="flex flex-col items-start gap-2 border-2 border-ink bg-panel p-4">
          <Kicker>Not loaded</Kicker>
          <p className="m-0" style={{ fontSize: "var(--text-small)" }}>The saved places didn't arrive. The connection may have dropped.</p>
          <button type="button" className="umbra-start-button" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      ) : !data ? (
        <p className="m-0" role="status" style={{ fontSize: "var(--text-small)", color: "var(--color-ink-muted)" }}>Opening the directory…</p>
      ) : showEntry && place ? (
        <div role="tabpanel" id="reel-panel-entry" aria-labelledby="reel-tab-entry">
          <Entry key={place.key} place={place} data={data} {...props} />
        </div>
      ) : (
        <div role="tabpanel" id="reel-panel-directory" aria-labelledby="reel-tab-directory">
          <Directory data={data} {...props} />
        </div>
      )}
    </section>
  );
}

function Bullet({ place }: { place: Pick<ReelPlace, "cat" | "prec"> }) {
  const style = REEL_CATEGORIES[place.cat];
  return (
    <span
      className={`umbra-reel-bullet${place.prec === "area" ? " umbra-reel-bullet--area" : ""}`}
      style={{ "--reel-fill": style.fill, "--reel-ink": style.ink } as CSSProperties}
      aria-hidden="true"
    >
      {style.letter}
    </span>
  );
}

function Directory({ data, query, onQueryChange, inViewOnly, onInViewOnlyChange, viewBounds, mapCenter, onGoToCity, onSelect, onFlyTo }: ReelPanelProps & { data: ReelDataset }) {
  // Each panel's own pattern ids: a phone mounts the panel twice (the hidden sidebar and the sheet), and a
  // swatch pointing at the hidden copy's pattern paints nothing.
  const hatchPrefix = `reel-directory-hatch${useId().replace(/:/g, "")}`;
  const all = useMemo(() => Object.values(data.places), [data]);
  const q = query.trim().toLowerCase();
  const list = all.filter((p) => {
    if (inViewOnly && viewBounds && !inBounds(p, viewBounds)) return false;
    if (!q) return true;
    const hay = `${p.name} ${p.hood} ${p.district} ${p.reels.map((n) => data.reels.find((r) => r.n === n)?.title ?? "").join(" ")}`.toLowerCase();
    return q.split(/\s+/).every((word) => hay.includes(word));
  });
  const { south, north, west, east } = CITIES.hk.bounds;
  const away = mapCenter !== null && !(mapCenter[0] >= south && mapCenter[0] <= north && mapCenter[1] >= west && mapCenter[1] <= east);
  const offMap = data.reels.filter((r) => r.places.length === 0);

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col items-start gap-1" data-directions-section="Directory">
        <Kicker plated>Directory</Kicker>
        <h2 className="m-0 font-display text-verdict font-semibold leading-tight">Saved in Hong Kong</h2>
        <p className="m-0" style={{ fontSize: "var(--text-small)", color: "var(--color-ink-muted)" }}>
          {data.reels.length} saved reels, {all.length} places on the map.
        </p>
      </header>

      {away && (
        <div className="flex flex-col items-start gap-2 border-2 border-ink bg-panel p-3">
          <p className="m-0" style={{ fontSize: "var(--text-small)" }}>These places are all in Hong Kong, away from where the map is now.</p>
          <button type="button" className="umbra-start-button" onClick={onGoToCity}>Go to Hong Kong</button>
        </div>
      )}

      <input
        type="search"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder="Search the directory"
        aria-label="Search saved places"
        className="min-h-11 w-full border-2 border-ink bg-panel px-3 text-ink"
        style={{ fontSize: "16px" }}
      />
      <label className="flex min-h-11 items-center gap-2" style={{ fontSize: "var(--text-small)" }}>
        <input type="checkbox" checked={inViewOnly} onChange={(e) => onInViewOnlyChange(e.target.checked)} className="h-5 w-5" style={{ accentColor: "var(--color-ink)" }} />
        List only what's in view
        <span className="ml-auto tabular-nums font-extrabold" style={{ fontFamily: "var(--font-numeric)" }}>{list.length}<span className="sr-only"> places listed</span></span>
      </label>

      {list.length === 0 && (
        <p className="m-0" role="status" style={{ fontSize: "var(--text-small)", color: "var(--color-ink-muted)" }}>
          {inViewOnly ? "None of the saved places are in view. Pan or zoom out." : `Nothing in the directory matches “${query.trim()}”.`}
        </p>
      )}

      <svg width="0" height="0" className="umbra-reel-key__defs" aria-hidden="true">
        <HatchDefs prefix={hatchPrefix} />
      </svg>
      {REGIONS.map(({ name, n }) => {
        const inRegion = list.filter((p) => p.region === name);
        if (inRegion.length === 0) return null;
        const hoods = new Map<string, ReelPlace[]>();
        for (const p of inRegion) hoods.set(p.hood, [...(hoods.get(p.hood) ?? []), p]);
        return (
          <section key={name} aria-label={name}>
            <h3 className="m-0 mt-2 flex items-center gap-2 border-b-2 border-ink pb-1" data-directions-section={name}>
              {/* The territory's hatch, as the map draws it zoomed out (M6). */}
              <svg className="umbra-reel-key__swatch" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="1" y="1" width="22" height="22" fill={`url(#${hatchPrefix}-${REEL_TERRITORIES[name].key})`} />
              </svg>
              <span className="umbra-kicker mr-auto" style={{ color: "var(--color-ink)" }}>0{n} / {name}</span>
              <span className="tabular-nums font-extrabold" style={{ fontFamily: "var(--font-numeric)", fontSize: "var(--text-caption)" }}>{inRegion.length}</span>
            </h3>
            {[...hoods.entries()]
              .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
              .map(([hood, places]) => (
                <div key={hood}>
                  <h4 className="umbra-kicker m-0 mt-3" data-directions-section={hood}>{hood}</h4>
                  <ul className="m-0 list-none p-0">
                    {places
                      .sort((a, b) => a.name.localeCompare(b.name))
                      .map((p) => (
                        <li key={p.key}>
                          <button
                            type="button"
                            onClick={() => {
                              onSelect(p.key);
                              onFlyTo(p);
                            }}
                            className="umbra-reel-row"
                          >
                            <Bullet place={p} />
                            <span className="umbra-reel-row__name">{p.name}</span>
                            <span className="umbra-reel-row__leader" aria-hidden="true" />
                            <span className="umbra-reel-row__reels">{p.reels.map((r) => `#${r}`).join(" ")}</span>
                          </button>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
          </section>
        );
      })}

      {offMap.length > 0 && (
        <details className="mt-4 border-t-2 border-ink pt-2" data-directions-section="Not on the map">
          <summary className="flex min-h-11 cursor-pointer items-center umbra-kicker" style={{ color: "var(--color-ink)" }}>
            Not on the map · {offMap.length} reels
          </summary>
          <ul className="m-0 flex list-none flex-col gap-2 p-0" style={{ fontSize: "var(--text-small)" }}>
            {offMap.map((r) => (
              <li key={r.n}>
                <span className="font-semibold">#{r.n} {r.title}.</span>{" "}
                <span style={{ color: "var(--color-ink-muted)" }}>{r.mapNote}</span>{" "}
                <a href={r.url} target="_blank" rel="noopener noreferrer" className="underline">Open the reel</a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Entry({ place, data, onDirections, onAddStop, onSelect, onFlyTo }: ReelPanelProps & { place: ReelPlace; data: ReelDataset }) {
  const reels = place.reels.map((n) => data.reels.find((r) => r.n === n)).filter((r): r is Reel => Boolean(r));
  const [reelIndex, setReelIndex] = useState(0);
  const style = REEL_CATEGORIES[place.cat];
  const reel = reels[Math.min(reelIndex, reels.length - 1)];

  return (
    <article className="flex flex-col gap-4 umbra-ink-reveal" data-directions-section="Entry">
      <header className="flex flex-col items-start gap-2">
        <span className="flex items-center gap-2">
          <Bullet place={place} />
          <Kicker plated>{style.label}</Kicker>
        </span>
        <h2 className="m-0 font-display text-verdict font-semibold leading-tight">{place.name}</h2>
        <p className="m-0" style={{ fontSize: "var(--text-caption)", color: "var(--color-ink-muted)" }}>{precisionCaption(place)}</p>
      </header>

      <div className="flex flex-col gap-2">
        <button type="button" onClick={() => onDirections(place)} className="umbra-start-button">Directions here</button>
        {onAddStop && (
          <button
            type="button"
            onClick={() => onAddStop(place)}
            className="flex min-h-11 items-center justify-center border-2 border-ink bg-panel px-3 font-extrabold uppercase tracking-wider hover:bg-ground focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-current"
            style={{ fontFamily: "var(--font-label)", fontSize: "var(--text-caption)" }}
          >
            Add as a stop
          </button>
        )}
      </div>

      <dl className="m-0 border-y-2" style={{ borderColor: "var(--color-ink)" }} data-directions-section="Facts">
        <EntryLine term="Address">{place.addr}</EntryLine>
        <EntryLine term="Area">{place.hood} · {place.district} District</EntryLine>
        <EntryLine term="MTR">
          {place.mtrM < 1000 ? (
            <>{place.mtr} · <Num>{place.walkMin} min</Num> walk</>
          ) : (
            <>{place.mtr} is <Num>{(place.mtrM / 1000).toFixed(1)} km</Num> away: take a bus, minibus or taxi</>
          )}
        </EntryLine>
        <EntryLine term="Allow"><Num>{fmtMinutes(place.mins)}</Num></EntryLine>
        <EntryLine term="Best time">{place.best}</EntryLine>
      </dl>
      <p className="m-0 -mt-2" style={{ fontSize: "var(--text-caption)", color: "var(--color-ink-muted)" }}>
        Walking time is a straight-line guide from the nearest station, not a route. Hours, where noted, come from public listings; check before going.
      </p>

      {place.note && <p className="m-0 leading-relaxed" style={{ fontSize: "var(--text-small)" }}>{place.note}</p>}

      {reel && (
        <section className="flex flex-col gap-2" data-directions-section="Reel">
          {reels.length > 1 && (
            <fieldset className="m-0 flex flex-wrap gap-2 border-0 p-0">
              <legend className="sr-only">Reels that feature this place</legend>
              {reels.map((r, i) => (
                <button
                  key={r.n}
                  type="button"
                  aria-pressed={r === reel}
                  onClick={() => setReelIndex(i)}
                  className={`min-h-11 border-2 border-ink px-3 font-extrabold uppercase tracking-wider focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-current ${r === reel ? "bg-ink text-on-ink" : "bg-panel text-ink hover:bg-ground"}`}
                  style={{ fontFamily: "var(--font-label)", fontSize: "var(--text-caption)" }}
                >
                  Reel #{r.n}
                </button>
              ))}
            </fieldset>
          )}
          <ReelCard key={reel.n} reel={reel} />
        </section>
      )}

      {place.nearby.length > 0 && (
        <section data-directions-section="Nearby">
          <h3 className="umbra-kicker m-0">Nearby, also saved</h3>
          <ul className="m-0 list-none p-0">
            {place.nearby.map(([key, metres]) => {
              const other = data.places[key];
              if (!other) return null;
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(key);
                      onFlyTo(other);
                    }}
                    className="umbra-reel-row"
                  >
                    <Bullet place={other} />
                    <span className="umbra-reel-row__name">{other.name}</span>
                    <span className="umbra-reel-row__leader" aria-hidden="true" />
                    <span className="umbra-reel-row__reels">{metres} m</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </article>
  );
}

function ReelCard({ reel }: { reel: Reel }) {
  const [playing, setPlaying] = useState(false);
  return (
    <div className="flex flex-col gap-2 border-2 border-ink bg-panel p-3">
      <span className="umbra-kicker">#{reel.n} · {reel.kind} · saved {reel.saved}</span>
      <h3 className="m-0 font-display text-xl font-semibold leading-tight">{reel.title}</h3>
      <p className="m-0" style={{ fontSize: "var(--text-small)" }}>{reel.about}</p>
      {reel.tips && <p className="m-0" style={{ fontSize: "var(--text-small)" }}><b>Tip.</b> {reel.tips}</p>}
      {reel.until && !reel.ended && <p className="m-0" style={{ fontSize: "var(--text-small)" }}><b>Runs until</b> <Num>{reel.until}</Num></p>}
      {reel.ended && <p className="m-0" style={{ fontSize: "var(--text-small)" }}><b>This event has ended.</b></p>}
      {reel.unlocated.length > 0 && (
        <p className="m-0" style={{ fontSize: "var(--text-caption)", color: "var(--color-ink-muted)" }}>Also named in this reel, without an address: {reel.unlocated.join(", ")}.</p>
      )}
      {playing ? (
        <iframe
          src={embedUrl(reel.url)}
          title={`Reel #${reel.n}: ${reel.title}`}
          className="w-full border-2 border-ink"
          style={{ height: "30rem" }}
          allow="encrypted-media; picture-in-picture"
          loading="lazy"
        />
      ) : (
        <button type="button" onClick={() => setPlaying(true)} className="umbra-start-button">
          Play reel
        </button>
      )}
      <p className="m-0" style={{ fontSize: "var(--text-caption)", color: "var(--color-ink-muted)" }}>
        Playing loads it from Instagram.{" "}
        <a href={reel.url} target="_blank" rel="noopener noreferrer" className="underline">Open it there instead</a>
      </p>
    </div>
  );
}

function Num({ children }: { children: ReactNode }) {
  return <span className="tabular-nums font-extrabold" style={{ fontFamily: "var(--font-numeric)" }}>{children}</span>;
}

/** One ruled guidebook line, as in `PlaceDetail`. */
function EntryLine({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] items-baseline gap-2 border-b py-2 last:border-b-0" style={{ borderColor: "var(--color-rule)" }}>
      <dt className="umbra-kicker">{term}</dt>
      <dd className="m-0 min-w-0" style={{ fontSize: "var(--text-body)" }}>{children}</dd>
    </div>
  );
}

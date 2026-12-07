import { useEffect, useId, useRef, useState } from "react";
import { REEL_CATEGORIES, REEL_CATEGORY_ORDER, REEL_TERRITORIES, REEL_TERRITORY_ORDER } from "../lib/reelPlaces/categories";
import { HatchDefs } from "./ReelHatch";

/**
 * The reel layer's compact key (M6): what each ink and letter means, which hatch
 * is which territory, and what the dashed ring says. A button opens it; the
 * button, Escape or a press elsewhere closes it.
 */
export default function ReelKey() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const hatch = `reel-key-hatch${id.replace(/:/g, "")}`;
  const root = useRef<HTMLDivElement>(null);

  // Escape, or a press anywhere else (the map, on a phone), closes it.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPress = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPress);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPress);
    };
  }, [open]);

  return (
    <div ref={root} className="umbra-reel-key">
      <button
        type="button"
        className="umbra-reel-key__button"
        aria-expanded={open}
        aria-controls={`${hatch}-plate`}
        onClick={() => setOpen((o) => !o)}
      >
        Map key
      </button>
      {open && (
        <section id={`${hatch}-plate`} className="umbra-reel-key__plate" aria-label="Map key">
          <h3 className="umbra-kicker">Post types</h3>
          <ul className="umbra-reel-key__list umbra-reel-key__list--two">
            {REEL_CATEGORY_ORDER.map((cat) => {
              const c = REEL_CATEGORIES[cat];
              return (
                <li key={cat}>
                  <span className="umbra-reel-bullet" style={{ "--reel-fill": c.fill, "--reel-ink": c.ink } as React.CSSProperties} aria-hidden="true">
                    {c.letter}
                  </span>
                  {c.label}
                </li>
              );
            })}
            <li>
              <span className="umbra-reel-bullet umbra-reel-bullet--area" style={{ "--reel-fill": REEL_CATEGORIES.eat.fill } as React.CSSProperties} aria-hidden="true">
                E
              </span>
              Neighbourhood only
            </li>
          </ul>
          <h3 className="umbra-kicker">Territories, zoomed out</h3>
          <svg width="0" height="0" className="umbra-reel-key__defs" aria-hidden="true">
            <HatchDefs prefix={hatch} />
          </svg>
          <ul className="umbra-reel-key__list">
            {REEL_TERRITORY_ORDER.map((region) => {
              const t = REEL_TERRITORIES[region];
              return (
                <li key={region}>
                  <svg className="umbra-reel-key__swatch" viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="1" y="1" width="22" height="22" fill={`url(#${hatch}-${t.key})`} />
                  </svg>
                  <span>
                    0{t.zone} / {region}
                    <span className="umbra-reel-key__note"> · {t.hatch}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

import type * as maplibregl from "maplibre-gl";
import Sigil from "./ui/Sigil";

/** Pitch the 3D view tilts to. Enough to read building height without losing the street. */
const TILTED_PITCH_DEG = 55;

interface FloatingMapControlsProps {
  mapRef: React.MutableRefObject<maplibregl.Map | null>;
  onLocateMe: () => void;
  isLocating: boolean;
  onShare?: () => void;
  shareStatus?: "idle" | "copied" | "error";
  /** Rain objective toggle — absent keeps the control out of the column. */
  rainMode?: boolean;
  onRainModeChange?: (mode: boolean) => void;
  /** Deprecated compatibility props; rain has no intensity slider. */
  rainIntensity?: number;
  onRainIntensityChange?: (v: number) => void;
  /** Track M: shows the saved reel places over the map. Absent keeps the control out. */
  reelsOn?: boolean;
  onReelsToggle?: () => void;
}

export default function FloatingMapControls({
  mapRef,
  onLocateMe,
  isLocating,
  onShare,
  shareStatus = "idle",
  rainMode = false,
  onRainModeChange,
  rainIntensity: _rainIntensity = 5,
  onRainIntensityChange: _onRainIntensityChange,
  reelsOn = false,
  onReelsToggle,
}: FloatingMapControlsProps) {
  return (
    <div className="flex flex-col gap-3">
      {/* Zoom in */}
      <button
        type="button"
        onClick={() => mapRef.current?.zoomIn()}
        className="hidden md:flex w-12 h-12 bg-panel shadow-hard-2 items-center justify-center text-ink-muted hover:text-ink transition-colors"
        aria-label="Zoom in"
        title="Zoom in"
      >
        <span className="material-symbols-outlined">add</span>
      </button>

      {/* Zoom out */}
      <button
        type="button"
        onClick={() => mapRef.current?.zoomOut()}
        className="hidden md:flex w-12 h-12 bg-panel shadow-hard-2 items-center justify-center text-ink-muted hover:text-ink transition-colors"
        aria-label="Zoom out"
        title="Zoom out"
      >
        <span className="material-symbols-outlined">remove</span>
      </button>

      <div className="hidden md:block h-px w-8 bg-rule-strong self-center my-1" />

      {/* Saved reels (Track M): on phones too, above the sun/rain switch. */}
      {onReelsToggle && (
        <button
          type="button"
          onClick={onReelsToggle}
          aria-pressed={reelsOn}
          aria-label={reelsOn ? "Hide saved reels" : "Show saved reels"}
          title={reelsOn ? "Hide saved reels" : "Show saved reels"}
          className={`flex w-12 h-12 self-center shadow-hard-2 items-center justify-center transition-colors ${
            reelsOn ? "bg-ink text-on-ink" : "bg-panel text-ink-muted hover:text-ink"
          }`}
        >
          <span className="material-symbols-outlined" aria-hidden="true" style={reelsOn ? { fontVariationSettings: "'FILL' 1" } : undefined}>
            bookmarks
          </span>
        </button>
      )}

      {/* On a phone this column is only the sun/rain switch, stacked vertically
          (#162): zoom is pinch, locate lives in the search pill and share rides
          the route card. The directions sheet shows the same switch. */}
      {onRainModeChange && (
          <fieldset
            className="flex flex-col md:flex-row overflow-hidden shadow-xl self-center border-0 p-0 m-0"
            aria-label="Route objective"
          >
            <button
              type="button"
              onClick={() => onRainModeChange(false)}
              aria-pressed={!rainMode}
              title="Route by sun exposure"
              className={`w-12 h-11 md:w-14 md:h-10 flex items-center justify-center transition-colors ${
                !rainMode ? "bg-ink text-on-ink" : "bg-panel text-ink-muted hover:text-ink"
              }`}
            >
              <Sigil name="sun" />
            </button>
            <button
              type="button"
              onClick={() => onRainModeChange(true)}
              aria-pressed={rainMode}
              title="Route away from rain (experimental)"
              className={`w-12 h-11 md:w-14 md:h-10 flex items-center justify-center transition-colors ${
                rainMode ? "bg-rain text-on-rain" : "bg-panel text-ink-muted hover:text-route"
              }`}
            >
              <Sigil name="rain" />
            </button>
          </fieldset>
      )}

      {onShare && (
        <button
          type="button"
          onClick={onShare}
          className="hidden md:flex w-12 h-12 bg-panel shadow-hard-2 items-center justify-center text-ink-muted hover:text-ink transition-colors"
          aria-label={shareStatus === "copied" ? "Share link copied" : "Copy share link"}
          title={shareStatus === "copied" ? "Copied" : shareStatus === "error" ? "Copy failed" : "Copy share link"}
        >
          <span
            className="material-symbols-outlined"
            style={{ fontVariationSettings: shareStatus === "copied" ? "'FILL' 1" : undefined }}
          >
            {shareStatus === "copied" ? "check" : "ios_share"}
          </span>
        </button>
      )}

      {/* My Location */}
      <button
        type="button"
        onClick={onLocateMe}
        className="hidden md:flex w-12 h-12 bg-panel shadow-hard-2 items-center justify-center text-ink-muted hover:text-ink transition-colors"
        aria-label="My location"
        title="My location"
        disabled={isLocating}
      >
        {isLocating ? (
          <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 20 20" className="animate-spin text-ink">
            <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="32" strokeDashoffset="8" strokeLinecap="round" />
          </svg>
        ) : (
          <span className="material-symbols-outlined" style={{ fontVariationSettings: "'FILL' 1" }}>my_location</span>
        )}
      </button>
    </div>
  );
}

/** The 2D/3D tilt toggle, rendered in its own left-side column by `page.tsx`. */
export function Tilt3DButton({
  mapRef,
  pitch,
}: {
  mapRef: React.MutableRefObject<maplibregl.Map | null>;
  /** Current camera pitch in degrees, from `useShadowTime`. 0 means top-down. */
  pitch: number;
}) {
  const is3D = pitch > 0;
  return (
    <button
      type="button"
      onClick={() => {
        const map = mapRef.current;
        if (!map) return;
        const to3D = map.getPitch() === 0;
        // Tilting is the one camera move that can provoke motion sickness, so honour
        // the OS setting rather than easing into it.
        const reduceMotion =
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const camera = { pitch: to3D ? TILTED_PITCH_DEG : 0 };
        if (reduceMotion) map.jumpTo(camera);
        else map.easeTo({ ...camera, duration: 400 });
      }}
      className={`w-12 h-12 shadow-xl flex items-center justify-center transition-colors ${
        is3D ? "bg-ink text-on-ink" : "bg-panel text-ink-muted hover:text-ink"
      }`}
      aria-pressed={is3D}
      aria-label={is3D ? "Return to 2D map" : "Tilt to 3D map"}
      title={is3D ? "Return to 2D map" : "Tilt to 3D map"}
    >
      <span className="material-symbols-outlined">3d_rotation</span>
    </button>
  );
}

/** Persisted choices for the reel map. Unreadable or hand-edited values fall back to defaults. */

export const REEL_LAYER_KEY = "umbra:reelLayer";
export const REEL_PANEL_KEY = "umbra:reelPanel";

export const PANEL_MIN_WIDTH = 360;
export const PANEL_MAX_WIDTH = 640;
/** The sidebar's registered width (`--spacing-sidebar`). */
export const PANEL_DEFAULT_WIDTH = 408;

export interface PanelRect { x: number; y: number; w: number; h: number }

export type PanelDock =
  | { mode: "docked"; width: number }
  | { mode: "floating"; rect: PanelRect };

export const DEFAULT_DOCK: PanelDock = { mode: "docked", width: PANEL_DEFAULT_WIDTH };

/** A docked width or floating window width inside 360–640 px, in whole px. */
export const clampPanelWidth = (w: number) => Math.round(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, w)));
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A dock state from anything: the stored JSON, or a caller's request. */
export function normalizeDock(value: unknown): PanelDock {
  if (value === null || typeof value !== "object") return DEFAULT_DOCK;
  const v = value as Record<string, unknown>;
  if (v.mode === "docked" && finite(v.width)) return { mode: "docked", width: clampPanelWidth(v.width) };
  if (v.mode === "floating" && v.rect && typeof v.rect === "object") {
    const r = v.rect as Record<string, unknown>;
    if (finite(r.x) && finite(r.y) && finite(r.w) && finite(r.h) && r.w > 0 && r.h > 0) {
      return { mode: "floating", rect: { x: r.x, y: r.y, w: clampPanelWidth(r.w), h: Math.max(240, r.h) } };
    }
  }
  return DEFAULT_DOCK;
}

export function readLayerOn(): boolean {
  try {
    return localStorage.getItem(REEL_LAYER_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeLayerOn(on: boolean): void {
  try {
    if (on) localStorage.setItem(REEL_LAYER_KEY, "1");
    else localStorage.removeItem(REEL_LAYER_KEY);
  } catch {
    // Storage unavailable (private mode, quota): the choice lasts this session only.
  }
}

export function readDock(): PanelDock {
  try {
    const raw = localStorage.getItem(REEL_PANEL_KEY);
    return raw ? normalizeDock(JSON.parse(raw)) : DEFAULT_DOCK;
  } catch {
    return DEFAULT_DOCK;
  }
}

export function writeDock(dock: PanelDock): void {
  try {
    localStorage.setItem(REEL_PANEL_KEY, JSON.stringify(dock));
  } catch {
    // As above.
  }
}

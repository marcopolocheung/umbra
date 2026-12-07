/**
 * Geometry for the reel panel's dock (Track M, M5): the docked width, and the
 * torn-off window's rectangle, kept inside the viewport. Pure, in CSS px.
 */
import { clampPanelWidth, PANEL_MAX_WIDTH, PANEL_MIN_WIDTH, type PanelRect } from "./storage";

export interface Viewport {
  w: number;
  h: number;
}

/** A floating window keeps at least this much of the viewport's edge clear. */
export const VIEWPORT_MARGIN_PX = 8;
/** ...and stays below the desktop search bar (16 px down, 56 px tall), so its header is never covered. */
export const VIEWPORT_TOP_PX = 88;
/** The shortest a floating window gets. */
export const PANEL_MIN_HEIGHT = 240;
/** The header dragged this far past the sidebar's edge tears the panel off. */
export const TEAR_OFF_PX = 24;
/** A window let go with the pointer this close to the left edge docks again. */
export const REDOCK_EDGE_PX = 48;
/** The separator's arrow-key step; with Shift, the large step. */
export const WIDTH_STEP_PX = 16;
export const WIDTH_BIG_STEP_PX = 64;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The separator's keyboard: arrows widen or narrow by a step (Shift: a large
 * one), Home and End go to the narrowest and widest. Any other key: `null`.
 */
export function widthForKey(width: number, key: string, shift = false): number | null {
  const step = shift ? WIDTH_BIG_STEP_PX : WIDTH_STEP_PX;
  switch (key) {
    case "ArrowRight":
      return clampPanelWidth(width + step);
    case "ArrowLeft":
      return clampPanelWidth(width - step);
    case "Home":
      return PANEL_MIN_WIDTH;
    case "End":
      return PANEL_MAX_WIDTH;
    default:
      return null;
  }
}

/** The tallest a window can be in this viewport. */
const maxHeight = (vp: Viewport) => Math.max(PANEL_MIN_HEIGHT, vp.h - VIEWPORT_TOP_PX - VIEWPORT_MARGIN_PX);
/** The widest a window can be in this viewport, never past the panel's own limit. */
const maxWidth = (vp: Viewport) => Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, vp.w - 2 * VIEWPORT_MARGIN_PX));

/**
 * A window wholly inside the viewport: its size within the panel's limits
 * (and the viewport's), then slid back in from any edge it crosses.
 */
export function clampRect(r: PanelRect, vp: Viewport): PanelRect {
  const w = Math.round(clamp(r.w, PANEL_MIN_WIDTH, maxWidth(vp)));
  const h = Math.round(clamp(r.h, PANEL_MIN_HEIGHT, maxHeight(vp)));
  const x = Math.round(clamp(r.x, VIEWPORT_MARGIN_PX, Math.max(VIEWPORT_MARGIN_PX, vp.w - w - VIEWPORT_MARGIN_PX)));
  const y = Math.round(clamp(r.y, VIEWPORT_TOP_PX, Math.max(VIEWPORT_TOP_PX, vp.h - h - VIEWPORT_MARGIN_PX)));
  return { x, y, w, h };
}

/** The window moved by a drag of its header. */
export function moveRect(r: PanelRect, dx: number, dy: number, vp: Viewport): PanelRect {
  return clampRect({ ...r, x: r.x + dx, y: r.y + dy }, vp);
}

/** The window resized from its bottom-right corner: the top-left stays put, the corner stops at the viewport. */
export function resizeRect(r: PanelRect, dw: number, dh: number, vp: Viewport): PanelRect {
  const w = clamp(r.w + dw, PANEL_MIN_WIDTH, Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, vp.w - r.x - VIEWPORT_MARGIN_PX)));
  const h = clamp(r.h + dh, PANEL_MIN_HEIGHT, Math.max(PANEL_MIN_HEIGHT, vp.h - r.y - VIEWPORT_MARGIN_PX));
  return clampRect({ ...r, w, h }, vp);
}

/** Whether a header drag has crossed far enough past the docked panel's edge to tear it off. */
export function tearsOff(pointerX: number, dockedWidth: number): boolean {
  return pointerX > dockedWidth + TEAR_OFF_PX;
}

/** Whether a window let go here docks again. */
export function redocks(pointerX: number): boolean {
  return pointerX <= REDOCK_EDGE_PX;
}

/** A floating window's height when it is first torn off: most of the viewport, at most 720 px. */
const tornHeight = (vp: Viewport) => Math.min(720, vp.h - VIEWPORT_TOP_PX - VIEWPORT_MARGIN_PX);

/**
 * The window a tear-off makes: the docked width, with the header still under
 * the pointer where it was grabbed (`grab` is the pointer's offset inside the
 * header), kept inside the viewport.
 */
export function tearOffRect(pointer: { x: number; y: number }, grab: { x: number; y: number }, width: number, vp: Viewport): PanelRect {
  return clampRect({ x: pointer.x - grab.x, y: pointer.y - grab.y, w: width, h: tornHeight(vp) }, vp);
}

/** The window the keyboard's "Float" makes: the docked width, set just in from the top-left. */
export function floatRect(width: number, vp: Viewport): PanelRect {
  return clampRect({ x: 24, y: 88, w: width, h: tornHeight(vp) }, vp);
}

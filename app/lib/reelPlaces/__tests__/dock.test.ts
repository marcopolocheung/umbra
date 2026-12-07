import { describe, expect, it } from "vitest";
import {
  clampRect,
  floatRect,
  moveRect,
  PANEL_MIN_HEIGHT,
  redocks,
  resizeRect,
  tearOffRect,
  tearsOff,
  VIEWPORT_MARGIN_PX,
  VIEWPORT_TOP_PX,
  widthForKey,
} from "../dock";
import { PANEL_MAX_WIDTH, PANEL_MIN_WIDTH, type PanelRect } from "../storage";

const VP = { w: 1280, h: 900 };
const inside = (r: PanelRect, vp = VP) =>
  r.x >= VIEWPORT_MARGIN_PX && r.y >= VIEWPORT_TOP_PX && r.x + r.w <= vp.w - VIEWPORT_MARGIN_PX && r.y + r.h <= vp.h - VIEWPORT_MARGIN_PX;

describe("widthForKey", () => {
  it("steps with the arrows, further with Shift, and stops at 360 and 640", () => {
    expect(widthForKey(408, "ArrowRight")).toBe(424);
    expect(widthForKey(408, "ArrowLeft")).toBe(392);
    expect(widthForKey(408, "ArrowRight", true)).toBe(472);
    expect(widthForKey(632, "ArrowRight")).toBe(PANEL_MAX_WIDTH);
    expect(widthForKey(370, "ArrowLeft", true)).toBe(PANEL_MIN_WIDTH);
  });

  it("jumps to the ends with Home and End, and ignores other keys", () => {
    expect(widthForKey(500, "Home")).toBe(PANEL_MIN_WIDTH);
    expect(widthForKey(500, "End")).toBe(PANEL_MAX_WIDTH);
    expect(widthForKey(500, "Enter")).toBeNull();
    expect(widthForKey(500, "ArrowUp")).toBeNull();
  });
});

describe("clampRect", () => {
  it("keeps a window's header below the desktop search bar", () => {
    expect(clampRect({ x: 10, y: 10, w: 400, h: 400 }, VP).y).toBe(VIEWPORT_TOP_PX);
  });

  it("leaves a window that fits alone", () => {
    const r = { x: 100, y: 120, w: 420, h: 500 };
    expect(clampRect(r, VP)).toEqual(r);
  });

  it("slides a window back inside from any edge without changing its size", () => {
    for (const r of [{ x: -300, y: 150, w: 420, h: 500 }, { x: 1100, y: 700, w: 420, h: 500 }, { x: 400, y: -90, w: 420, h: 500 }]) {
      const c = clampRect(r, VP);
      expect(inside(c)).toBe(true);
      expect([c.w, c.h]).toEqual([420, 500]);
    }
  });

  it("keeps the size within the panel's limits and the viewport's", () => {
    expect(clampRect({ x: 10, y: 10, w: 100, h: 50 }, VP)).toMatchObject({ w: PANEL_MIN_WIDTH, h: PANEL_MIN_HEIGHT });
    const big = clampRect({ x: 0, y: 0, w: 2000, h: 2000 }, VP);
    expect(big.w).toBe(PANEL_MAX_WIDTH);
    expect(big.h).toBe(VP.h - VIEWPORT_TOP_PX - VIEWPORT_MARGIN_PX);
    expect(inside(big)).toBe(true);
  });

  it("brings a remembered window back on screen in a smaller viewport", () => {
    const small = { w: 900, h: 600 };
    const c = clampRect({ x: 1000, y: 500, w: 600, h: 800 }, small);
    expect(inside(c, small)).toBe(true);
  });
});

describe("moveRect and resizeRect", () => {
  it("moves by the drag and stops at the edges", () => {
    const r = { x: 100, y: 100, w: 400, h: 500 };
    expect(moveRect(r, 50, 30, VP)).toEqual({ x: 150, y: 130, w: 400, h: 500 });
    const flung = moveRect(r, 5000, 5000, VP);
    expect(inside(flung)).toBe(true);
    expect([flung.w, flung.h]).toEqual([400, 500]);
  });

  it("resizes from the corner, keeping the top-left, within the limits and the viewport", () => {
    const r = { x: 600, y: 300, w: 400, h: 400 };
    expect(resizeRect(r, 60, 80, VP)).toEqual({ x: 600, y: 300, w: 460, h: 480 });
    const grown = resizeRect(r, 1000, 1000, VP);
    expect([grown.x, grown.y]).toEqual([600, 300]);
    expect(inside(grown)).toBe(true);
    expect(resizeRect(r, -1000, -1000, VP)).toMatchObject({ x: 600, y: 300, w: PANEL_MIN_WIDTH, h: PANEL_MIN_HEIGHT });
  });
});

describe("tearing off and docking", () => {
  it("tears off only past the docked edge, and docks again near the left edge", () => {
    expect(tearsOff(420, 408)).toBe(false);
    expect(tearsOff(440, 408)).toBe(true);
    expect(redocks(30)).toBe(true);
    expect(redocks(200)).toBe(false);
  });

  it("keeps the header under the pointer where it was grabbed, at the docked width", () => {
    const r = tearOffRect({ x: 600, y: 120 }, { x: 150, y: 20 }, 480, VP);
    expect([r.x, r.y, r.w]).toEqual([450, 100, 480]);
    expect(inside(r)).toBe(true);
    expect(inside(tearOffRect({ x: 1270, y: 890 }, { x: 10, y: 10 }, 480, VP))).toBe(true);
  });

  it("floats from the keyboard at the docked width, inside the viewport", () => {
    const r = floatRect(500, VP);
    expect(r.w).toBe(500);
    expect(inside(r)).toBe(true);
  });
});

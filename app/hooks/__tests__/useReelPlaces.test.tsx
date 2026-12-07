/* @vitest-environment jsdom */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_DOCK, PANEL_MAX_WIDTH, PANEL_MIN_WIDTH, REEL_LAYER_KEY, REEL_PANEL_KEY } from "../../lib/reelPlaces/storage";
import { useReelPlaces } from "../useReelPlaces";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

describe("useReelPlaces", () => {
  it("starts off, toggles, and remembers the layer across reloads", () => {
    const { result } = renderHook(() => useReelPlaces());
    expect(result.current.on).toBe(false);
    act(() => result.current.toggle());
    expect(result.current.on).toBe(true);
    expect(localStorage.getItem(REEL_LAYER_KEY)).toBe("1");

    cleanup();
    const reloaded = renderHook(() => useReelPlaces());
    expect(reloaded.result.current.on).toBe(true);
    act(() => reloaded.result.current.toggle());
    expect(localStorage.getItem(REEL_LAYER_KEY)).toBeNull();
  });

  it("opens an entry on select and returns to the directory on null", () => {
    const { result } = renderHook(() => useReelPlaces());
    expect(result.current.view).toBe("directory");
    act(() => result.current.select("kungwo"));
    expect(result.current.selectedKey).toBe("kungwo");
    expect(result.current.view).toBe("entry");
    act(() => result.current.setView("directory"));
    expect(result.current.selectedKey).toBe("kungwo"); // switching tabs keeps the place
    act(() => result.current.select(null));
    expect(result.current.selectedKey).toBeNull();
    expect(result.current.view).toBe("directory");
  });

  it("persists the dock, clamped to the allowed width, and restores it", () => {
    const { result } = renderHook(() => useReelPlaces());
    expect(result.current.dock).toEqual(DEFAULT_DOCK);
    act(() => result.current.setDock({ mode: "docked", width: 9000 }));
    expect(result.current.dock).toEqual({ mode: "docked", width: PANEL_MAX_WIDTH });
    act(() => result.current.setDock({ mode: "floating", rect: { x: 120, y: 80, w: 100, h: 500 } }));
    expect(result.current.dock).toEqual({ mode: "floating", rect: { x: 120, y: 80, w: PANEL_MIN_WIDTH, h: 500 } });

    cleanup();
    expect(renderHook(() => useReelPlaces()).result.current.dock).toEqual({ mode: "floating", rect: { x: 120, y: 80, w: PANEL_MIN_WIDTH, h: 500 } });
  });

  it("falls back to the default dock when the stored value is unreadable", () => {
    for (const raw of ["{not json", JSON.stringify({ mode: "floating", rect: { x: "a" } }), JSON.stringify({ mode: "sideways" })]) {
      localStorage.setItem(REEL_PANEL_KEY, raw);
      expect(renderHook(() => useReelPlaces()).result.current.dock, raw).toEqual(DEFAULT_DOCK);
      cleanup();
    }
  });
});

/* @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type * as maplibregl from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";
import data from "../../lib/reelPlaces/data/hk-places.json";
import type { ReelDataset } from "../../lib/reelPlaces/types";
import ReelLayer from "../ReelLayer";

afterEach(cleanup);

const dataset = data as unknown as ReelDataset;
const KUNG_WO = dataset.places.kungwo;

/**
 * A stand-in for the map: a flat projection centred on Sham Shui Po, a settable
 * zoom, and recorded event handlers. Pixels per degree grow with zoom so blocks
 * merge when zoomed out and separate up close, as on the real map.
 */
function fakeMap(zoom: number) {
  const handlers = new Map<string, ((e?: unknown) => void)[]>();
  const scale = () => 2 ** zoom * 0.7;
  const map = {
    zoom,
    getZoom: () => map.zoom,
    getCanvas: () => ({ clientWidth: 1200, clientHeight: 800 }),
    project: ([lng, lat]: [number, number]) => ({ x: 600 + (lng - 114.1625) * scale(), y: 400 - (lat - 22.3301) * scale() }),
    on: (type: string, fn: (e?: unknown) => void) => handlers.set(type, [...(handlers.get(type) ?? []), fn]),
    off: (type: string, fn: (e?: unknown) => void) => handlers.set(type, (handlers.get(type) ?? []).filter((h) => h !== fn)),
    fitBounds: vi.fn(),
    fire: (type: string, e?: unknown) => (handlers.get(type) ?? []).forEach((h) => h(e)),
  };
  return map;
}

async function renderLayer(zoom: number, extra: Partial<React.ComponentProps<typeof ReelLayer>> = {}) {
  const map = fakeMap(zoom);
  const onSelect = vi.fn();
  const mapRef = { current: map as unknown as maplibregl.Map };
  render(<ReelLayer mapRef={mapRef} ready selectedKey={null} onSelect={onSelect} {...extra} />);
  await screen.findAllByRole("button");
  return { map, onSelect };
}

describe("ReelLayer", () => {
  it("draws a pin per place at street zoom and opens the entry on a tap", async () => {
    const { onSelect } = await renderLayer(17);
    const pin = screen.getByRole("button", { name: `${KUNG_WO.name}, Cafe & dessert` });
    expect(screen.queryByRole("button", { name: /saved places here/ })).toBeNull();
    fireEvent.click(pin);
    expect(onSelect).toHaveBeenCalledWith("kungwo");
  });

  it("previews on hover and lets the preview go the moment the pointer leaves", async () => {
    await renderLayer(17);
    const pin = screen.getByRole("button", { name: `${KUNG_WO.name}, Cafe & dessert` });
    fireEvent.pointerEnter(pin, { pointerType: "mouse" });
    expect(document.querySelector(".umbra-reel-peek")?.textContent).toContain(KUNG_WO.name);
    fireEvent.pointerLeave(pin, { pointerType: "mouse" });
    expect(document.querySelector(".umbra-reel-peek")).toBeNull();
  });

  it("does not preview while the interface is hidden", async () => {
    await renderLayer(17, { hidePeek: true });
    fireEvent.pointerEnter(screen.getByRole("button", { name: `${KUNG_WO.name}, Cafe & dessert` }), { pointerType: "mouse" });
    expect(document.querySelector(".umbra-reel-peek")).toBeNull();
  });

  it("merges blocks into counts zoomed out, opens one on a ring, and closes it on Escape", async () => {
    const { map } = await renderLayer(13);
    const counts = screen.getAllByRole("button", { name: /saved places here/ });
    expect(counts.length).toBeGreaterThan(0);
    const biggest = counts.reduce((a, b) => (Number(a.textContent) >= Number(b.textContent) ? a : b));
    const n = Number(biggest.textContent);
    fireEvent.click(biggest);
    expect(document.querySelectorAll(".umbra-reel-pin.umbra-stamp")).toHaveLength(n);
    expect(document.querySelector(".umbra-reel-clear")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Zoom here" }));
    expect(map.fitBounds).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".umbra-reel-clear")).toBeNull();

    fireEvent.click(screen.getAllByRole("button", { name: /saved places here/ })[0]);
    expect(document.querySelector(".umbra-reel-clear")).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.querySelector(".umbra-reel-clear")).toBeNull();
  });

  it("closes an open count when the user moves the map, but not when the app does", async () => {
    const { map } = await renderLayer(13);
    fireEvent.click(screen.getAllByRole("button", { name: /saved places here/ })[0]);
    act(() => map.fire("movestart", {}));
    expect(document.querySelector(".umbra-reel-clear")).not.toBeNull();
    act(() => map.fire("movestart", { originalEvent: new Event("pointerdown") }));
    expect(document.querySelector(".umbra-reel-clear")).toBeNull();
  });

  it("credits OpenStreetMap while the layer is on", async () => {
    await renderLayer(17);
    expect(screen.getByText("Places © OpenStreetMap contributors")).toBeTruthy();
  });

  it("drops a hover when the camera moves, so a pin that merged away can't bring its preview back", async () => {
    const { map } = await renderLayer(17);
    fireEvent.pointerEnter(screen.getByRole("button", { name: `${KUNG_WO.name}, Cafe & dessert` }), { pointerType: "mouse" });
    expect(document.querySelector(".umbra-reel-peek")).not.toBeNull();
    act(() => map.fire("movestart", {}));
    expect(document.querySelector(".umbra-reel-peek")).toBeNull();
  });

  it("ends a thread at the count a sibling is drawn in, not at an empty spot", async () => {
    await renderLayer(13, { selectedKey: "bakehouse" });
    const ends = new Set([...document.querySelectorAll(".umbra-reel-thread")].flatMap((t) => (t.getAttribute("points") ?? "").split(" ")));
    const drawn = new Set(
      [...document.querySelectorAll<HTMLElement>(".umbra-reel-pin, .umbra-reel-count")].map((el) => `${parseFloat(el.style.left)},${parseFloat(el.style.top)}`),
    );
    expect(ends.size).toBeGreaterThan(0);
    for (const end of ends) expect(drawn.has(end)).toBe(true);
  });

  it("threads the selected place to the other places its reels name", async () => {
    // Bakehouse is in two multi-place reels (#3 and #25).
    await renderLayer(13, { selectedKey: "bakehouse" });
    expect(document.querySelectorAll(".umbra-reel-thread").length).toBe(2);
  });
});

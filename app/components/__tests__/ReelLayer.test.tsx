/* @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type * as maplibregl from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
      [...document.querySelectorAll<HTMLElement>(".umbra-reel-pin, .umbra-reel-count")].map((el) =>
        el.style.translate ? el.style.translate.replace(/px/g, "").replace(" ", ",") : `${parseFloat(el.style.left)},${parseFloat(el.style.top)}`,
      ),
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

describe("ReelLayer territories and key (M6)", () => {
  const hatch = () => document.querySelector<SVGGElement>(".umbra-reel-territories");

  it("hatches the four territories under the pins zoomed out, and credits the district data", async () => {
    await renderLayer(12);
    await screen.findByText(/Districts: Home Affairs Department/);
    const g = hatch();
    expect(g?.querySelectorAll("path")).toHaveLength(4);
    expect(g?.style.opacity).toBe("1");
    const fills = [...(g?.querySelectorAll("path") ?? [])].map((p) => p.getAttribute("fill"));
    expect(fills.sort()).toEqual(["url(#reel-hatch-hki)", "url(#reel-hatch-kln)", "url(#reel-hatch-lan)", "url(#reel-hatch-nt)"]);
    // Under everything else the layer draws: the first thing in its ink layer after the patterns.
    expect(document.querySelector(".umbra-reel-layer__ink > g")).toBe(g);
  });

  it("fades the hatching between zoom 13 and street zoom, and drops it there", async () => {
    const { map } = await renderLayer(12);
    await screen.findByText(/Districts: Home Affairs Department/);
    map.zoom = 14;
    act(() => map.fire("move"));
    await vi.waitFor(() => expect(hatch()?.style.opacity).toBe("0.5"));
    map.zoom = 15;
    act(() => map.fire("move"));
    await vi.waitFor(() => expect(hatch()).toBeNull());
    expect(screen.getByText("Places © OpenStreetMap contributors")).toBeTruthy();
  });

  it("opens a compact key of inks and letters, territories and the dashed ring, and closes it on Escape", async () => {
    await renderLayer(12);
    const button = screen.getByRole("button", { name: "Map key" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    const key = screen.getByRole("region", { name: "Map key" });
    for (const label of ["Eat", "Cafe & dessert", "Shop", "Sights", "Outdoors", "Workshop", "Time-limited", "Neighbourhood only"]) expect(key.textContent).toContain(label);
    for (const t of ["Hong Kong Island", "Kowloon", "New Territories", "Lantau & Islands"]) expect(key.textContent).toContain(t);
    expect(key.querySelectorAll(".umbra-reel-bullet")).toHaveLength(8);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Map key" })).toBeNull();
    // A press elsewhere (the map, on a phone) closes it too; one inside doesn't.
    fireEvent.click(button);
    fireEvent.pointerDown(screen.getByRole("region", { name: "Map key" }));
    expect(screen.getByRole("region", { name: "Map key" })).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("region", { name: "Map key" })).toBeNull();
  });

  it("anchors the hatch to the map, so its lines pan with the land", async () => {
    const { map } = await renderLayer(12);
    await screen.findByText(/Districts: Home Affairs Department/);
    const shift = () => document.querySelector("#reel-hatch-nt")?.getAttribute("patternTransform");
    const before = shift();
    const project = map.project;
    map.project = ([lng, lat]: [number, number]) => {
      const q = project([lng, lat]);
      return { x: q.x + 3, y: q.y + 5 };
    };
    act(() => map.fire("move"));
    await vi.waitFor(() => expect(shift()).not.toBe(before));
  });

  it("hides the key with the interface", async () => {
    await renderLayer(12, { hidePeek: true });
    expect(screen.queryByRole("button", { name: "Map key" })).toBeNull();
  });
});

describe("ReelLayer at street zoom (M4)", () => {
  const LAU = dataset.places.lausumkee;
  const label = (p: typeof KUNG_WO) => new RegExp(`^${p.name.replace(/[()]/g, "\\$&")}, `);
  const pos = (el: HTMLElement) => (el.style.translate || "0px 0px").split(" ").map((v) => parseFloat(v));

  /** Animation frames run by hand, 16 ms apart, in step with performance.now(). */
  let frames: FrameRequestCallback[] = [];
  let clock = 0;
  beforeEach(() => {
    frames = [];
    clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const run = (n: number) =>
    act(() => {
      for (let i = 0; i < n && frames.length; i++) {
        clock += 16;
        const due = frames;
        frames = [];
        for (const cb of due) cb(clock);
      }
    });
  const drag = (el: HTMLElement, dx: number, dy: number) => {
    const [x, y] = [100, 100];
    fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: x, clientY: y });
    for (let i = 1; i <= 5; i++) {
      clock += 16;
      fireEvent.pointerMove(el, { pointerId: 1, clientX: x + (dx * i) / 5, clientY: y + (dy * i) / 5 });
      run(1);
    }
    fireEvent.pointerUp(el, { pointerId: 1, clientX: x + dx, clientY: y + dy });
    fireEvent.click(el);
  };

  it("never opens the entry at the end of a drag; a plain click still does", async () => {
    const { onSelect } = await renderLayer(17);
    run(200);
    const pin = screen.getByRole("button", { name: label(KUNG_WO) });
    expect(pin.className).toContain("is-draggable");
    drag(pin, 0, 60);
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.pointerDown(pin, { pointerId: 2, button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(pin, { pointerId: 2, clientX: 52, clientY: 51 }); // inside the slop: still a tap
    fireEvent.pointerUp(pin, { pointerId: 2, clientX: 52, clientY: 51 });
    fireEvent.click(pin);
    expect(onSelect).toHaveBeenCalledWith("kungwo");
  });

  it("stretches a dragged pin on a rubber band, swells it, then springs it home", async () => {
    await renderLayer(17);
    run(200);
    const pin = screen.getByRole("button", { name: label(KUNG_WO) });
    const [hx, hy] = pos(pin);
    fireEvent.pointerDown(pin, { pointerId: 1, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(pin, { pointerId: 1, clientX: 0, clientY: -600 });
    run(1);
    const [, gy] = pos(pin);
    expect(hy - gy).toBeGreaterThan(80);
    expect(hy - gy).toBeLessThan(90);
    expect(pin.className).toContain("is-gripped");
    expect(document.querySelectorAll(".umbra-reel-foot").length).toBeGreaterThan(0);

    fireEvent.pointerUp(pin, { pointerId: 1, clientX: 0, clientY: -600 });
    expect(pin.className).not.toContain("is-gripped");
    let overshot = false;
    for (let i = 0; i < 300 && frames.length; i++) {
      run(1);
      if (pos(pin)[1] > hy + 1) overshot = true;
    }
    expect(overshot).toBe(true);
    const [ex, ey] = pos(pin);
    expect(Math.hypot(ex - hx, ey - hy)).toBeLessThan(1);
  });

  it("shoves the neighbour a dragged pin runs into", async () => {
    await renderLayer(17);
    run(200);
    const kungwo = screen.getByRole("button", { name: label(KUNG_WO) });
    const lau = screen.getByRole("button", { name: label(LAU) });
    const [kx, ky] = pos(kungwo);
    const [lx, ly] = pos(lau);
    const toward = Math.hypot(lx - kx, ly - ky);
    fireEvent.pointerDown(kungwo, { pointerId: 1, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(kungwo, { pointerId: 1, clientX: ((lx - kx) / toward) * 400, clientY: ((ly - ky) / toward) * 400 });
    run(20);
    const [nx, ny] = pos(lau);
    expect(Math.hypot(nx - lx, ny - ly)).toBeGreaterThan(5);
    const [dx, dy] = pos(kungwo);
    expect(Math.hypot(nx - dx, ny - dy)).toBeGreaterThanOrEqual(27);
  });

  it("ignores a second finger mid-drag, so the first pin's grip still lets go", async () => {
    await renderLayer(17);
    run(200);
    const kungwo = screen.getByRole("button", { name: label(KUNG_WO) });
    const lau = screen.getByRole("button", { name: label(LAU) });
    fireEvent.pointerDown(kungwo, { pointerId: 1, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(kungwo, { pointerId: 1, clientX: 0, clientY: -40 });
    fireEvent.pointerDown(lau, { pointerId: 2, button: 0, clientX: 300, clientY: 300 });
    fireEvent.pointerUp(lau, { pointerId: 2, clientX: 300, clientY: 300 });
    fireEvent.pointerUp(kungwo, { pointerId: 1, clientX: 0, clientY: -40 });
    expect(document.querySelector(".umbra-reel-pin.is-gripped")).toBeNull();
  });

  it("snaps home with no spring under reduced motion", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), addEventListener: () => {}, removeEventListener: () => {} }));
    await renderLayer(17);
    run(5);
    const pin = screen.getByRole("button", { name: label(KUNG_WO) });
    const [hx, hy] = pos(pin);
    fireEvent.pointerDown(pin, { pointerId: 1, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(pin, { pointerId: 1, clientX: 0, clientY: -60 });
    run(1);
    expect(pos(pin)[1]).toBeLessThan(hy - 30);
    fireEvent.pointerUp(pin, { pointerId: 1, clientX: 0, clientY: -60 });
    run(1);
    expect(pos(pin)).toEqual([hx, hy]);
    expect(frames).toHaveLength(0);
  });

  it("is not draggable below street zoom", async () => {
    await renderLayer(14.5);
    for (const pin of document.querySelectorAll(".umbra-reel-pin")) expect(pin.className).not.toContain("is-draggable");
  });
});


/* @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import data from "../../lib/reelPlaces/data/hk-places.json";
import type { ReelDataset } from "../../lib/reelPlaces/types";
import type { ReelPanelView } from "../../hooks/useReelPlaces";
import ReelPanel, { embedUrl, precisionCaption } from "../ReelPanel";

afterEach(cleanup);

const dataset = data as unknown as ReelDataset;
const KUNG_WO = dataset.places.kungwo; // one reel, building-level, Sham Shui Po
const HAK_DEI = dataset.places.hakdei; // three reels
const CENTRAL: [number, number] = [22.282, 114.158];
const REGIONS = ["Hong Kong Island", "Kowloon", "New Territories", "Lantau & Islands"];
/** Directory rows: list items inside the territory sections (the off-map list is separate). */
const rows = () => REGIONS.flatMap((name) => screen.queryAllByRole("region", { name }).flatMap((r) => within(r).queryAllByRole("listitem")));

type Props = ComponentProps<typeof ReelPanel>;

/** The panel with page.tsx's wiring stood in by local state, so tab and selection changes take effect. */
function Harness(overrides: Partial<Props> & { initialKey?: string | null }) {
  const { initialKey = null, ...rest } = overrides;
  const [selectedKey, setSelectedKey] = useState<string | null>(initialKey);
  const [view, setView] = useState<ReelPanelView>(initialKey ? "entry" : "directory");
  const [query, setQuery] = useState("");
  const [inViewOnly, setInViewOnly] = useState(false);
  return (
    <ReelPanel
      selectedKey={selectedKey}
      view={view}
      onViewChange={setView}
      onSelect={(key) => {
        setSelectedKey(key);
        setView(key ? "entry" : "directory");
      }}
      onFlyTo={() => {}}
      query={query}
      onQueryChange={setQuery}
      inViewOnly={inViewOnly}
      onInViewOnlyChange={setInViewOnly}
      viewBounds={null}
      mapCenter={CENTRAL}
      onGoToCity={() => {}}
      onDirections={() => {}}
      {...rest}
    />
  );
}

describe("ReelPanel", () => {
  it("lists every mapped place by territory and opens an entry from a row", async () => {
    const onFlyTo = vi.fn();
    render(<Harness onFlyTo={onFlyTo} />);
    const directory = await screen.findByRole("tabpanel");
    expect(within(directory).getByRole("heading", { name: "Saved in Hong Kong" })).toBeTruthy();
    for (const region of REGIONS) expect(within(directory).getByRole("region", { name: region })).toBeTruthy();
    expect(rows().length).toBe(Object.keys(dataset.places).length);

    fireEvent.click(within(directory).getByRole("button", { name: /Kung Wo Beancurd Factory/ }));
    expect(onFlyTo).toHaveBeenCalledWith(KUNG_WO);
    expect(screen.getByRole("tab", { name: "Entry" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("heading", { level: 2, name: KUNG_WO.name })).toBeTruthy();
    expect(screen.getByText(precisionCaption(KUNG_WO))).toBeTruthy();
  });

  it("heads each territory with the hatch the map draws for it zoomed out", async () => {
    render(<Harness />);
    const directory = await screen.findByRole("tabpanel");
    const keys = { "Hong Kong Island": "hki", Kowloon: "kln", "New Territories": "nt", "Lantau & Islands": "lan" } as Record<string, string>;
    for (const region of REGIONS) {
      const fill = within(directory).getByRole("region", { name: region }).querySelector("h3 rect")?.getAttribute("fill") ?? "";
      const id = fill.match(/^url\(#(.+)\)$/)?.[1] ?? "";
      expect(id.endsWith(`-${keys[region]}`)).toBe(true);
      // The pattern it points at lives in this same panel.
      expect(directory.querySelector(`[id="${id}"]`)?.tagName.toLowerCase()).toBe("pattern");
    }
  });

  it("gives each mounted panel its own hatch ids, so a hidden copy can't blank the swatches (phones mount two)", async () => {
    render(
      <>
        <Harness />
        <Harness />
      </>,
    );
    await vi.waitFor(() => expect(screen.getAllByRole("tabpanel")).toHaveLength(2));
    const ids = [...document.querySelectorAll("pattern")].map((p) => p.id);
    expect(ids.length).toBeGreaterThanOrEqual(8);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps the entry tab unusable until a place is picked", async () => {
    render(<Harness />);
    await screen.findByRole("tabpanel");
    expect((screen.getByRole("tab", { name: "Pick a place" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("sends the place itself to Directions here, and offers a stop only during directions", async () => {
    const onDirections = vi.fn();
    const onAddStop = vi.fn();
    const { unmount } = render(<Harness initialKey="kungwo" onDirections={onDirections} />);
    fireEvent.click(await screen.findByRole("button", { name: "Directions here" }));
    expect(onDirections).toHaveBeenCalledWith(KUNG_WO);
    expect(screen.queryByRole("button", { name: "Add as a stop" })).toBeNull();
    unmount();

    render(<Harness initialKey="kungwo" onDirections={onDirections} onAddStop={onAddStop} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add as a stop" }));
    expect(onAddStop).toHaveBeenCalledWith(KUNG_WO);
  });

  it("loads nothing from Instagram until Play reel is pressed", async () => {
    render(<Harness initialKey="hakdei" />);
    await screen.findByRole("heading", { level: 2, name: HAK_DEI.name });
    expect(document.querySelector("iframe")).toBeNull();
    // A place in several reels switches between them.
    const second = dataset.reels.find((r) => r.n === HAK_DEI.reels[1])!;
    fireEvent.click(screen.getByRole("button", { name: `Reel #${second.n}` }));
    expect(screen.getByRole("heading", { name: second.title })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Play reel" }));
    expect(document.querySelector("iframe")?.getAttribute("src")).toBe(embedUrl(second.url));
  });

  it("lists only what's in view when asked", async () => {
    // A box round Sham Shui Po holds a handful of places, not the whole city.
    const ssp = { south: 22.325, north: 22.336, west: 114.155, east: 114.17 };
    const inside = Object.values(dataset.places).filter((p) => p.lat >= ssp.south && p.lat <= ssp.north && p.lng >= ssp.west && p.lng <= ssp.east);
    render(<Harness viewBounds={ssp} />);
    await screen.findByRole("tabpanel");
    fireEvent.click(screen.getByRole("checkbox", { name: /List only what's in view/ }));
    expect(inside.length).toBeGreaterThan(0);
    expect(rows().length).toBe(inside.length);
    expect(screen.getByRole("checkbox", { name: /List only what's in view/ }).closest("label")?.textContent).toContain(`${inside.length} places listed`);
  });

  it("offers to go to Hong Kong when the map is elsewhere", async () => {
    const onGoToCity = vi.fn();
    render(<Harness mapCenter={[40.75, -73.98]} onGoToCity={onGoToCity} />);
    fireEvent.click(await screen.findByRole("button", { name: "Go to Hong Kong" }));
    expect(onGoToCity).toHaveBeenCalled();
  });

  it("builds the embed address for reel and post links alike", () => {
    expect(embedUrl("https://www.instagram.com/reel/Df1-t3SyEaL/")).toBe("https://www.instagram.com/reel/Df1-t3SyEaL/embed/");
    expect(embedUrl("https://www.instagram.com/p/DfxPuHvkoXQ")).toBe("https://www.instagram.com/p/DfxPuHvkoXQ/embed/");
  });
});

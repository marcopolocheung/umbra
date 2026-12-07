/* @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PanelDock } from "../../lib/reelPlaces/storage";
import DockablePanel from "../DockablePanel";

afterEach(cleanup);

/** The panel with its dock state held the way page.tsx holds it, and every change recorded. */
function Harness({ initial, onChange, hideWindow }: { initial: PanelDock; onChange: (d: PanelDock) => void; hideWindow?: boolean }) {
  const [dock, setDock] = useState(initial);
  return (
    <DockablePanel
      dock={dock}
      onDockChange={(next) => {
        onChange(next);
        setDock(next);
      }}
      title="Saved reels"
      railLabel="Reel directory sections"
      hideWindow={hideWindow}
    >
      <p>Directory body</p>
    </DockablePanel>
  );
}

function setup(initial: PanelDock, hideWindow = false) {
  const onChange = vi.fn();
  render(<Harness initial={initial} onChange={onChange} hideWindow={hideWindow} />);
  const last = () => onChange.mock.calls.at(-1)?.[0] as PanelDock | undefined;
  return { onChange, last };
}

const pointer = (type: "pointermove" | "pointerup", clientX: number, clientY: number) =>
  act(() => {
    window.dispatchEvent(Object.assign(new Event(type), { clientX, clientY, button: 0 }));
  });

describe("DockablePanel docked", () => {
  it("resizes from the keyboard on its separator, within 360–640", () => {
    const { last } = setup({ mode: "docked", width: 408 });
    const sep = screen.getByRole("separator", { name: "Resize saved reels" });
    expect(sep.getAttribute("aria-valuenow")).toBe("408");
    fireEvent.keyDown(sep, { key: "ArrowRight" });
    expect(last()).toEqual({ mode: "docked", width: 424 });
    expect(sep.getAttribute("aria-valuenow")).toBe("424");
    fireEvent.keyDown(sep, { key: "ArrowLeft", shiftKey: true });
    expect(last()).toEqual({ mode: "docked", width: 360 });
    fireEvent.keyDown(sep, { key: "End" });
    expect(last()).toEqual({ mode: "docked", width: 640 });
  });

  it("resizes by dragging the separator, clamped", () => {
    const { last } = setup({ mode: "docked", width: 408 });
    fireEvent.pointerDown(screen.getByRole("separator"), { button: 0, clientX: 408, clientY: 300 });
    pointer("pointermove", 508, 300);
    expect(last()).toEqual({ mode: "docked", width: 508 });
    pointer("pointermove", 1200, 300);
    expect(last()).toEqual({ mode: "docked", width: 640 });
    pointer("pointerup", 1200, 300);
  });

  it("tears off when its header is dragged past the edge, follows the pointer, and docks again near the left edge", () => {
    const { last } = setup({ mode: "docked", width: 408 });
    const header = screen.getByText("Saved reels").parentElement as HTMLElement;
    fireEvent.pointerDown(header, { button: 0, clientX: 120, clientY: 100 });
    pointer("pointermove", 300, 110); // still inside the sidebar: nothing yet
    expect(last()).toBeUndefined();
    pointer("pointermove", 500, 110);
    const torn = last();
    expect(torn?.mode).toBe("floating");
    expect(screen.getByText("Saved reels are floating over the map.")).toBeTruthy();
    expect(document.querySelector(".umbra-dock-window")?.textContent).toContain("Directory body");

    pointer("pointermove", 560, 150);
    const moved = last();
    if (moved?.mode !== "floating" || torn?.mode !== "floating") throw new Error("not floating");
    expect(moved.rect.x - torn.rect.x).toBe(60);

    pointer("pointermove", 20, 150);
    expect(document.querySelector(".umbra-dock-target")).not.toBeNull();
    pointer("pointerup", 20, 150);
    expect(last()).toEqual({ mode: "docked", width: moved.rect.w });
    expect(document.querySelector(".umbra-dock-window")).toBeNull();
  });

  it("floats from its header button, for the keyboard", () => {
    const { last } = setup({ mode: "docked", width: 480 });
    fireEvent.click(screen.getByRole("button", { name: "Float saved reels over the map" }));
    const d = last();
    expect(d?.mode).toBe("floating");
    if (d?.mode === "floating") expect(d.rect.w).toBe(480);
  });
});

describe("DockablePanel floating", () => {
  const FLOAT: PanelDock = { mode: "floating", rect: { x: 200, y: 100, w: 420, h: 500 } };

  it("draws the window where it was left, kept on screen, with the panel on its own station rail", () => {
    setup({ mode: "floating", rect: { x: 5000, y: 100, w: 420, h: 500 } });
    const win = document.querySelector<HTMLElement>(".umbra-dock-window");
    expect(win?.textContent).toContain("Directory body");
    expect(parseFloat(win?.style.left ?? "0") + 420).toBeLessThanOrEqual(window.innerWidth);
    expect(screen.getByRole("scrollbar", { name: "Reel directory sections" })).toBeTruthy();
  });

  it("resizes from its corner", () => {
    const { last } = setup(FLOAT);
    fireEvent.pointerDown(document.querySelector(".umbra-dock-corner") as HTMLElement, { button: 0, clientX: 620, clientY: 600 });
    pointer("pointermove", 680, 640);
    expect(last()).toEqual({ mode: "floating", rect: { x: 200, y: 100, w: 480, h: 540 } });
    pointer("pointerup", 680, 640);
  });

  it("docks from the sidebar's note or the header button, at its own width", () => {
    const { last } = setup(FLOAT);
    fireEvent.click(screen.getByRole("button", { name: "Dock them here" }));
    expect(last()).toEqual({ mode: "docked", width: 420 });
    cleanup();
    const again = setup(FLOAT);
    fireEvent.click(screen.getByRole("button", { name: "Dock saved reels in the sidebar" }));
    expect(again.last()).toEqual({ mode: "docked", width: 420 });
  });

  it("moves a remembered window that lies off this screen from where it is drawn, on the first drag", () => {
    const { last } = setup({ mode: "floating", rect: { x: 5000, y: 100, w: 420, h: 500 } });
    const win = document.querySelector<HTMLElement>(".umbra-dock-window") as HTMLElement;
    const drawnX = parseFloat(win.style.left);
    fireEvent.pointerDown(win.querySelector(".umbra-dock-header") as HTMLElement, { button: 0, clientX: drawnX + 100, clientY: 110 });
    pointer("pointermove", drawnX + 50, 110);
    const d = last();
    if (d?.mode !== "floating") throw new Error("not floating");
    expect(d.rect.x).toBe(drawnX - 50);
    pointer("pointerup", drawnX + 50, 110);
  });

  it("hands focus to the button that undoes a keyboard float or dock", () => {
    setup({ mode: "docked", width: 420 });
    const float = screen.getByRole("button", { name: "Float saved reels over the map" });
    float.focus();
    fireEvent.click(float);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Dock saved reels in the sidebar" }));
    fireEvent.click(document.activeElement as HTMLElement);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Float saved reels over the map" }));
  });

  it("hides its window with the interface", () => {
    setup(FLOAT, true);
    expect(document.querySelector(".umbra-dock-window")).toBeNull();
    expect(screen.getByText("Saved reels are floating over the map.")).toBeTruthy();
  });
});

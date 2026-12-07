import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  clampRect,
  floatRect,
  moveRect,
  redocks,
  resizeRect,
  tearOffRect,
  tearsOff,
  type Viewport,
  widthForKey,
} from "../lib/reelPlaces/dock";
import {
  clampPanelWidth,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  type PanelDock,
} from "../lib/reelPlaces/storage";
import DirectionsScrollDecor from "./DirectionsScrollDecor";

interface DockablePanelProps {
  dock: PanelDock;
  /** Every change: a resize step, a move, a tear-off or a re-dock. page.tsx persists it. */
  onDockChange: (dock: PanelDock) => void;
  /** True while the docked edge is being dragged, so the shell can drop its width transition. */
  onResizingChange?: (resizing: boolean) => void;
  /** What the header calls the panel, e.g. "Saved reels". */
  title: string;
  /** The station rail's name for the floating window's scroller. */
  railLabel: string;
  /** `uiHidden`: a floating window hides with the rest of the interface. */
  hideWindow?: boolean;
  children: ReactNode;
}

const viewport = (): Viewport => ({ w: window.innerWidth, h: window.innerHeight });

type Gesture =
  | { kind: "resize"; startX: number; startWidth: number }
  | { kind: "header"; startX: number; startY: number; grabX: number; grabY: number; width: number }
  | { kind: "move"; lastX: number; lastY: number }
  | { kind: "corner"; lastX: number; lastY: number };

/**
 * A desktop panel that docks in the sidebar slot or floats over the map (Track
 * M, M5). Docked, its right edge is a separator (drag, or arrow keys) between
 * 360 and 640 px; dragging its header past that edge tears it off into a
 * window that moves by its header and resizes from its corner, kept inside the
 * viewport, and docks again when let go near the left edge. The header's
 * button does the same from the keyboard. Floating, the panel scrolls on its
 * own station rail; the sidebar shows where it went and offers to dock it.
 */
export default function DockablePanel({
  dock,
  onDockChange,
  onResizingChange,
  title,
  railLabel,
  hideWindow = false,
  children,
}: DockablePanelProps) {
  const gesture = useRef<Gesture | null>(null);
  const dockRef = useRef(dock);
  dockRef.current = dock;
  const [nearEdge, setNearEdge] = useState(false);
  const [vp, setVp] = useState<Viewport>(viewport);
  const scrollRef = useRef<HTMLDivElement>(null);
  // After a float or dock from the keyboard, focus lands on the button that undoes it, wherever it now is.
  const focusSwitch = useRef(false);
  const switchButton = useRef<HTMLButtonElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refocus when the mode changes, not on every render
  useEffect(() => {
    if (!focusSwitch.current) return;
    focusSwitch.current = false;
    switchButton.current?.focus();
  }, [dock.mode]);
  const switchTo = (next: PanelDock) => {
    focusSwitch.current = true;
    onDockChange(next);
  };

  useEffect(() => {
    const onResize = () => setVp(viewport());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Gestures follow the pointer on the window, so a tear-off (which re-renders the panel in a new place) doesn't drop them.
  useEffect(() => {
    const move = (event: globalThis.PointerEvent) => {
      const g = gesture.current;
      const d = dockRef.current;
      if (!g) return;
      if (g.kind === "resize" && d.mode === "docked") {
        onDockChange({
          mode: "docked",
          width: clampPanelWidth(g.startWidth + event.clientX - g.startX),
        });
      } else if (g.kind === "header" && d.mode === "docked") {
        if (tearsOff(event.clientX, d.width)) {
          onDockChange({
            mode: "floating",
            rect: tearOffRect(
              { x: event.clientX, y: event.clientY },
              { x: g.grabX, y: g.grabY },
              d.width,
              viewport(),
            ),
          });
          gesture.current = { kind: "move", lastX: event.clientX, lastY: event.clientY };
        }
      } else if ((g.kind === "move" || g.kind === "corner") && d.mode === "floating") {
        const dx = event.clientX - g.lastX;
        const dy = event.clientY - g.lastY;
        // Start from the window as drawn: a remembered one may lie off this (smaller) screen.
        const from = clampRect(d.rect, viewport());
        const rect =
          g.kind === "move"
            ? moveRect(from, dx, dy, viewport())
            : resizeRect(from, dx, dy, viewport());
        // Track the pointer through what the window actually did, so a clamped edge doesn't build up slack.
        g.lastX += g.kind === "move" ? rect.x - from.x : rect.w - from.w;
        g.lastY += g.kind === "move" ? rect.y - from.y : rect.h - from.h;
        onDockChange({ mode: "floating", rect });
        if (g.kind === "move") setNearEdge(redocks(event.clientX));
      }
    };
    const up = (event: globalThis.PointerEvent) => {
      const g = gesture.current;
      if (!g) return;
      gesture.current = null;
      setNearEdge(false);
      const d = dockRef.current;
      if (g.kind === "resize") onResizingChange?.(false);
      if (g.kind === "move" && d.mode === "floating" && redocks(event.clientX))
        onDockChange({ mode: "docked", width: clampPanelWidth(d.rect.w) });
      document.body.style.userSelect = "";
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [onDockChange, onResizingChange]);

  const begin = (event: PointerEvent<HTMLElement>, g: Gesture) => {
    if (event.button !== 0) return;
    // A press on the header's own button is a click, not a drag.
    if (
      (g.kind === "header" || g.kind === "move") &&
      (event.target as HTMLElement).closest("button")
    )
      return;
    event.preventDefault();
    gesture.current = g;
    document.body.style.userSelect = "none";
    if (g.kind === "resize") onResizingChange?.(true);
  };

  const header = (floating: boolean) => (
    <div
      className={`umbra-dock-header${floating ? "" : " umbra-dock-header--docked"}`}
      onPointerDown={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        if (floating) begin(event, { kind: "move", lastX: event.clientX, lastY: event.clientY });
        else if (dock.mode === "docked")
          begin(event, {
            kind: "header",
            startX: event.clientX,
            startY: event.clientY,
            grabX: event.clientX - box.left,
            grabY: event.clientY - box.top,
            width: dock.width,
          });
      }}
    >
      <span className="material-symbols-outlined umbra-dock-header__grip" aria-hidden="true">
        drag_indicator
      </span>
      <span className="umbra-dock-header__title">{title}</span>
      <button
        ref={switchButton}
        type="button"
        className="umbra-dock-header__button"
        aria-label={
          floating
            ? `Dock ${title.toLowerCase()} in the sidebar`
            : `Float ${title.toLowerCase()} over the map`
        }
        title={floating ? "Dock in the sidebar" : "Float over the map"}
        onClick={() =>
          dock.mode === "floating"
            ? switchTo({ mode: "docked", width: clampPanelWidth(dock.rect.w) })
            : switchTo({ mode: "floating", rect: floatRect(dock.width, viewport()) })
        }
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          {floating ? "dock_to_left" : "open_in_new"}
        </span>
      </button>
    </div>
  );

  if (dock.mode === "docked") {
    const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
      const next = widthForKey(dock.width, event.key, event.shiftKey);
      if (next === null) return;
      event.preventDefault();
      onDockChange({ mode: "docked", width: next });
    };
    return (
      <>
        {header(false)}
        {children}
        {/* biome-ignore lint/a11y/useSemanticElements: a focusable, valued separator is the ARIA window-splitter pattern; <hr> can't take focus or keys */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize ${title.toLowerCase()}`}
          aria-valuemin={PANEL_MIN_WIDTH}
          aria-valuemax={PANEL_MAX_WIDTH}
          aria-valuenow={dock.width}
          tabIndex={0}
          className="umbra-dock-separator"
          onPointerDown={(event) =>
            begin(event, { kind: "resize", startX: event.clientX, startWidth: dock.width })
          }
          onKeyDown={onKey}
        />
      </>
    );
  }

  const rect = clampRect(dock.rect, vp);
  return (
    <>
      <div className="umbra-dock-away">
        <p>{title} are floating over the map.</p>
        <button
          type="button"
          className="umbra-dock-away__button"
          onClick={() => switchTo({ mode: "docked", width: clampPanelWidth(dock.rect.w) })}
        >
          Dock them here
        </button>
      </div>
      {!hideWindow &&
        createPortal(
          <>
            {nearEdge && <div className="umbra-dock-target" aria-hidden="true" />}
            <div
              className="umbra-dock-window"
              style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
            >
              {header(true)}
              <div
                ref={scrollRef}
                id="reel-window-scroll"
                className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden directions-scroll"
              >
                <DirectionsScrollDecor
                  scrollRef={scrollRef}
                  rainMode={false}
                  windFromDeg={null}
                  windSpeedMs={null}
                  label={railLabel}
                />
                {children}
              </div>
              <div
                className="umbra-dock-corner"
                aria-hidden="true"
                onPointerDown={(event) =>
                  begin(event, { kind: "corner", lastX: event.clientX, lastY: event.clientY })
                }
              />
            </div>
          </>,
          document.body,
        )}
    </>
  );
}

import { useCallback, useState } from "react";
import { normalizeDock, readDock, readLayerOn, writeDock, writeLayerOn, type PanelDock } from "../lib/reelPlaces/storage";

export type ReelPanelView = "directory" | "entry";

/**
 * The reel map's state (Track M): whether the layer is on (remembered), which
 * place is open, what the panel shows and where it sits (remembered). Hover,
 * an opened count and drag offsets are the layer's own local UI state.
 */
export function useReelPlaces() {
  const [on, setOnState] = useState<boolean>(readLayerOn);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [view, setView] = useState<ReelPanelView>("directory");
  const [dock, setDockState] = useState<PanelDock>(readDock);
  const [query, setQuery] = useState("");
  const [inViewOnly, setInViewOnly] = useState(false);

  const setOn = useCallback((next: boolean) => {
    writeLayerOn(next);
    setOnState(next);
  }, []);

  const toggle = useCallback(() => {
    setOnState((was) => {
      writeLayerOn(!was);
      return !was;
    });
  }, []);

  /** Opens a place's entry; `null` returns to the directory. */
  const select = useCallback((key: string | null) => {
    setSelectedKey(key);
    setView(key === null ? "directory" : "entry");
  }, []);

  const setDock = useCallback((next: PanelDock) => {
    const normalized = normalizeDock(next);
    writeDock(normalized);
    setDockState(normalized);
  }, []);

  return { on, setOn, toggle, selectedKey, select, view, setView, dock, setDock, query, setQuery, inViewOnly, setInViewOnly };
}

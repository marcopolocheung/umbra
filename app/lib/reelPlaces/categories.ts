import type { ReelCategory } from "./types";

export interface ReelCategoryStyle {
  /** Identifier printed on the pin, so colour is never the only cue. */
  letter: string;
  label: string;
  /** Registered colour roles in `app/globals.css` (fill, and the letter's ink on it). */
  fill: string;
  ink: string;
}

/**
 * Seven inks picked off Umbra's reserved ramps (sun, shade, canopy, rain,
 * danger); every letter reaches 4.5:1 on its fill. Orchid sits near rain purple
 * and khaki near canopy green, which is why the letter is mandatory.
 */
export const REEL_CATEGORIES: Record<ReelCategory, ReelCategoryStyle> = {
  eat: { letter: "E", label: "Eat", fill: "var(--color-reel-eat)", ink: "var(--color-on-reel-eat)" },
  cafe: { letter: "C", label: "Cafe & dessert", fill: "var(--color-reel-cafe)", ink: "var(--color-on-reel-cafe)" },
  shop: { letter: "S", label: "Shop", fill: "var(--color-reel-shop)", ink: "var(--color-on-reel-shop)" },
  sight: { letter: "A", label: "Sights", fill: "var(--color-reel-sight)", ink: "var(--color-on-reel-sight)" },
  outdoor: { letter: "H", label: "Outdoors", fill: "var(--color-reel-outdoor)", ink: "var(--color-on-reel-outdoor)" },
  do: { letter: "W", label: "Workshop", fill: "var(--color-reel-do)", ink: "var(--color-on-reel-do)" },
  event: { letter: "T", label: "Time-limited", fill: "var(--color-reel-event)", ink: "var(--color-on-reel-event)" },
};

export const REEL_CATEGORY_ORDER: ReelCategory[] = ["eat", "cafe", "shop", "sight", "outdoor", "do", "event"];

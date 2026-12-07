import type { ReelCategory, ReelRegion } from "./types";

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

/**
 * The four territories (M6), each with its engraved hatch on the map zoomed
 * out, so the territories read by pattern, never by a colour that the reserved
 * meanings already own. `key` names the hatch.
 */
export const REEL_TERRITORIES: Record<ReelRegion, { key: "hki" | "kln" | "nt" | "lan"; zone: number; short: string; hatch: string }> = {
  "Hong Kong Island": { key: "hki", zone: 1, short: "HK Island", hatch: "Diagonal lines" },
  Kowloon: { key: "kln", zone: 2, short: "Kowloon", hatch: "Dots" },
  "New Territories": { key: "nt", zone: 3, short: "New Territories", hatch: "Level lines" },
  "Lantau & Islands": { key: "lan", zone: 4, short: "Lantau & Islands", hatch: "Cross-hatch" },
};

export const REEL_TERRITORY_ORDER: ReelRegion[] = ["Hong Kong Island", "Kowloon", "New Territories", "Lantau & Islands"];


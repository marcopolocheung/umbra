import fs from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { SHARE_URL, stubNetwork } from "./helpers/scenario";

/**
 * Track M, M2: the saved-reel panel in the desktop sidebar and the phone sheet.
 * The map sits in New York (the scenario's place), so the directory also offers
 * to go to Hong Kong; nothing here needs Hong Kong tiles.
 *
 * Set REEL_SHOTS_OUT to a folder to also write day and night review shots.
 */
const IDLE_URL = SHARE_URL.replace(/&a=[^&]*&b=[^&]*/, "");
const SHOTS = process.env.REEL_SHOTS_OUT;

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(400); // let the ink reveal finish
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

for (const theme of SHOTS ? (["day", "night"] as const) : (["day"] as const)) {
  test(`reel panel on a phone opens from the idle sheet and returns to it (${theme})`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "smoke", "The fixture basemap covers the panel");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript((value) => localStorage.setItem("umbra:uiTheme", value), theme);
    await stubNetwork(page, { basemap: "fixture" });
    await page.goto(IDLE_URL);

    await page.getByRole("button", { name: "Reopen trip panel" }).click();
    await page.getByRole("button", { name: "Saved reels", exact: true }).filter({ visible: true }).click();
    const panel = page.getByRole("region", { name: "Saved reels" }).filter({ visible: true });
    await expect(panel.getByRole("heading", { name: "Saved in Hong Kong" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Go to Hong Kong" })).toBeVisible();
    await expect(page.getByRole("scrollbar", { name: "Reel directory sections" }).filter({ visible: true })).toBeVisible();
    // A phone mounts the panel twice (hidden sidebar, sheet): their hatch patterns must not share ids.
    const ids = await page.locator("pattern").evaluateAll((ps) => ps.map((p) => p.id));
    expect(ids.length).toBeGreaterThanOrEqual(8);
    expect(new Set(ids).size).toBe(ids.length);
    await shoot(page, `phone-${theme}-directory`);
    if (SHOTS) {
      await panel.getByRole("region", { name: "Kowloon" }).locator("h3").scrollIntoViewIfNeeded();
      await shoot(page, `phone-${theme}-directory-hatch`);
    }

    await panel.getByRole("button", { name: /Kung Wo Beancurd Factory/ }).click();
    await expect(panel.getByRole("heading", { level: 2, name: "Kung Wo Beancurd Factory" })).toBeVisible();
    await expect(panel.getByRole("tab", { name: "Entry" })).toHaveAttribute("aria-selected", "true");
    // The entry opens at its top even though the row was picked further down the directory.
    await expect(panel.getByRole("button", { name: "Directions here" })).toBeInViewport();
    // Nothing loads from Instagram until asked.
    await expect(panel.locator("iframe")).toHaveCount(0);
    await shoot(page, `phone-${theme}-entry`);

    await panel.getByRole("button", { name: "Back to the trip" }).click();
    await expect(page.getByRole("heading", { name: "Where to?" }).filter({ visible: true })).toBeVisible();
  });
}

test("reel panel in the desktop sidebar keeps the trip and hands a place to directions", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "smoke", "The fixture basemap covers the panel");
  await stubNetwork(page, { basemap: "fixture" });
  await page.goto(SHARE_URL);

  const reelsTab = page.getByRole("button", { name: /Reels$/ });
  if (!(await reelsTab.isVisible())) await page.getByRole("button", { name: "Open panel" }).click();
  await reelsTab.click();
  const panel = page.getByRole("region", { name: "Saved reels" }).filter({ visible: true });
  await expect(panel.getByRole("heading", { name: "Saved in Hong Kong" })).toBeVisible();
  await expect(page.getByRole("scrollbar", { name: "Reel directory sections" }).filter({ visible: true })).toBeVisible();
  await shoot(page, "desktop-day-directory");

  await panel.getByRole("button", { name: /Kung Wo Beancurd Factory/ }).click();
  await expect(panel.getByRole("heading", { level: 2, name: "Kung Wo Beancurd Factory" })).toBeVisible();
  await shoot(page, "desktop-day-entry");

  // Directions here sets the destination and opens directions, panel replaced by the planner.
  await panel.getByRole("button", { name: "Directions here" }).click();
  await expect(page.locator(".directions-planning").filter({ visible: true })).toBeVisible();
  await expect
    .poll(() => page.locator(".directions-planning input").filter({ visible: true }).evaluateAll((inputs) => inputs.map((i) => (i as HTMLInputElement).value)))
    .toContain("Kung Wo Beancurd Factory");
});

test("dragging another pin at street zoom leaves the open entry alone; clicking it switches", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "smoke", "The fixture basemap covers the panel");
  await stubNetwork(page, { basemap: "fixture" });
  await page.goto("/?lat=22.3301&lng=114.1625&z=17");
  await page.getByRole("button", { name: "Show saved reels" }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "Kung Wo Beancurd Factory, Cafe & dessert" }).click();
  const panel = page.getByRole("region", { name: "Saved reels" }).filter({ visible: true });
  await expect(panel.getByRole("heading", { level: 2, name: "Kung Wo Beancurd Factory" })).toBeVisible();

  const other = page.getByRole("button", { name: "Lau Sum Kee Noodle, Eat" });
  const box = await other.boundingBox();
  if (!box) throw new Error("pin has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2 + 30, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await expect(panel.getByRole("heading", { level: 2, name: "Kung Wo Beancurd Factory" })).toBeVisible();

  await other.click();
  await expect(panel.getByRole("heading", { level: 2, name: "Lau Sum Kee Noodle" })).toBeVisible();
});

test("the directory heads each territory with the hatch the map draws for it zoomed out", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "smoke", "The fixture basemap covers the panel");
  await stubNetwork(page, { basemap: "fixture" });
  await page.goto("/?lat=22.36&lng=114.13&z=11");
  await page.getByRole("button", { name: "Open panel" }).click();
  await page.getByRole("button", { name: /Reels$/ }).click();
  const panel = page.getByRole("region", { name: "Saved reels" }).filter({ visible: true });
  for (const [region, key] of [["Hong Kong Island", "hki"], ["Kowloon", "kln"], ["New Territories", "nt"], ["Lantau & Islands", "lan"]] as const) {
    const swatch = panel.getByRole("region", { name: region }).locator("h3 svg");
    await expect(swatch).toBeVisible();
    await expect(swatch.locator("rect")).toHaveAttribute("fill", new RegExp(`^url\\(#reel-directory-hatch.*-${key}\\)$`));
  }
  // Every hatch pattern id is unique, so no swatch can point into a hidden copy of the panel.
  const ids = await page.locator("pattern").evaluateAll((ps) => ps.map((p) => p.id));
  expect(new Set(ids).size).toBe(ids.length);
  // The same hatch on the map, once the layer is on.
  await page.getByRole("button", { name: "Show saved reels" }).filter({ visible: true }).click();
  await expect(page.locator(".umbra-reel-territories path[fill='url(#reel-hatch-kln)']")).toHaveCount(1);
  await panel.getByRole("region", { name: "Kowloon" }).locator("h3").scrollIntoViewIfNeeded();
  await shoot(page, "desktop-directory-hatch");
});


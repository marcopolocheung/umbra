import fs from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { stubNetwork } from "./helpers/scenario";

/**
 * Track M, M3: the saved-reel switch and pin layer, over Sham Shui Po. The
 * fixture basemap has no Hong Kong buildings; the pins are a DOM overlay and
 * don't need them. Set REEL_SHOTS_OUT to also write review shots.
 */
const at = (zoom: number) => `/?lat=22.3301&lng=114.1625&z=${zoom}`;
const KUNG_WO = "Kung Wo Beancurd Factory, Cafe & dessert";
const SHOTS = process.env.REEL_SHOTS_OUT;

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

async function open(page: Page, url: string, theme: "day" | "night" = "day") {
  await page.addInitScript((value) => localStorage.setItem("umbra:uiTheme", value), theme);
  await stubNetwork(page, { basemap: "fixture" });
  await page.goto(url);
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
}

for (const theme of SHOTS ? (["day", "night"] as const) : (["day"] as const)) {
  test(`reel pins at street zoom preview on hover and open their entry (${theme})`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "smoke", "The fixture basemap covers the layer");
    await open(page, at(17), theme);
    const toggle = page.getByRole("button", { name: "Show saved reels" }).filter({ visible: true });
    await toggle.click();
    await expect(page.getByRole("button", { name: "Hide saved reels" }).filter({ visible: true })).toHaveAttribute("aria-pressed", "true");

    const pin = page.getByRole("button", { name: KUNG_WO });
    await expect(pin).toBeVisible();
    await pin.hover();
    await expect(page.locator(".umbra-reel-peek")).toContainText("Kung Wo Beancurd Factory");
    await shoot(page, `desktop-${theme}-hover`);
    await page.mouse.move(5, 300);
    await expect(page.locator(".umbra-reel-peek")).toHaveCount(0);

    await pin.click();
    const panel = page.getByRole("region", { name: "Saved reels" }).filter({ visible: true });
    await expect(panel.getByRole("heading", { level: 2, name: "Kung Wo Beancurd Factory" })).toBeVisible();
    await expect(page.getByText("Places © OpenStreetMap contributors")).toBeVisible();
    await shoot(page, `desktop-${theme}-selected`);

    // With the interface hidden the pins stay, and a tap on one keeps the panel hidden until it's shown again.
    // (The open sidebar covers the focus toggle on desktop, so close it first.)
    const heading = panel.getByRole("heading", { level: 2, name: "Kung Wo Beancurd Factory" });
    await page.getByRole("button", { name: "Close panel" }).click();
    await expect(heading).not.toBeInViewport();
    await page.getByRole("button", { name: "Hide interface" }).click();
    await pin.click();
    await page.waitForTimeout(400);
    await expect(heading).not.toBeInViewport();
    await page.getByRole("button", { name: "Show interface" }).click();
    await expect(heading).toBeInViewport();
  });
}

test("reel counts open with room made around them, and Zoom here separates them", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "smoke", "The fixture basemap covers the layer");
  await open(page, at(13));
  await page.getByRole("button", { name: "Show saved reels" }).filter({ visible: true }).click();
  const counts = page.getByRole("button", { name: /saved places here/ });
  await expect(counts.first()).toBeVisible();
  await shoot(page, "desktop-day-counts");

  // The biggest count in the open middle of the map (the timeline card covers the bottom edge).
  const sizes = await counts.evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect();
    return r.top > 120 && r.bottom < innerHeight - 220 && r.left > 120 && r.right < innerWidth - 160 ? Number(el.textContent) : 0;
  }));
  const biggest = sizes.indexOf(Math.max(...sizes));
  expect(sizes[biggest]).toBeGreaterThan(1);
  await counts.nth(biggest).click();
  await expect(page.locator(".umbra-reel-clear")).toHaveCount(1);
  await expect(page.locator(".umbra-reel-pin.umbra-stamp")).toHaveCount(sizes[biggest]);
  await shoot(page, "desktop-day-make-room");

  await page.getByRole("button", { name: "Zoom here" }).click();
  await expect(page.locator(".umbra-reel-clear")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Number(new URL(location.href).searchParams.get("z") ?? 0)), { timeout: 5000 }).not.toBe(13);
});

test("the reel switch is remembered across a reload", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "smoke", "The fixture basemap covers the layer");
  await open(page, at(17));
  await page.getByRole("button", { name: "Show saved reels" }).filter({ visible: true }).click();
  await expect(page.getByRole("button", { name: KUNG_WO })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: KUNG_WO })).toBeVisible();
});

test("on a phone the switch sits in the control stack and a pin opens the sheet", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "smoke", "The fixture basemap covers the layer");
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, at(17));
  await page.getByRole("button", { name: "Show saved reels" }).filter({ visible: true }).click();
  await shoot(page, "phone-day-pins");
  await page.getByRole("button", { name: KUNG_WO }).click();
  const panel = page.getByRole("region", { name: "Saved reels" }).filter({ visible: true });
  await expect(panel.getByRole("heading", { level: 2, name: "Kung Wo Beancurd Factory" })).toBeVisible();
  await shoot(page, "phone-day-entry");
});

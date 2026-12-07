import fs from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { stubNetwork } from "./helpers/scenario";

/**
 * Track M, M3: the saved-reel switch and pin layer, over Sham Shui Po. The
 * fixture basemap has no Hong Kong buildings; the pins are a DOM overlay and
 * don't need them. Set REEL_SHOTS_OUT to also write review shots.
 */
/** Noon and 9 pm, so day shots sit on the paper basemap and night shots on the night one. */
const lit = (theme: "day" | "night") => `&date=2026-12-07&time=${theme === "day" ? "12:00" : "21:00"}`;
const at = (zoom: number, theme: "day" | "night" = "day") => `/?lat=22.3301&lng=114.1625&z=${zoom}${lit(theme)}`;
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
    await open(page, at(17, theme), theme);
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

    // With the interface hidden the pins stay, and a tap on one selects it without opening the panel.
    // (The open sidebar covers the focus toggle on desktop, so close it first.)
    const heading = panel.getByRole("heading", { level: 2, name: "Kung Wo Beancurd Factory" });
    await page.getByRole("button", { name: "Close panel" }).click();
    await expect(heading).not.toBeInViewport();
    await page.getByRole("button", { name: "Hide interface" }).click();
    await pin.click();
    await page.waitForTimeout(400);
    await expect(heading).not.toBeInViewport();
    await page.getByRole("button", { name: "Show interface" }).click();
    await expect(heading).not.toBeInViewport();
    // The tap still chose the place: opening the panel shows its entry.
    await page.getByRole("button", { name: "Open panel" }).click();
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

for (const phone of [false, true]) {
  for (const theme of SHOTS ? (["day", "night"] as const) : (["day"] as const)) {
    const where = phone ? "phone" : "desktop";
    test(`at street zoom a pin drags on a rubber band without opening its entry, and a click opens it (${where}, ${theme})`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "smoke", "The fixture basemap covers the layer");
      if (phone) await page.setViewportSize({ width: 390, height: 844 });
      // Centred just below Kung Wo, so its pin has open map above it on a phone too.
      await open(page, `/?lat=22.3306&lng=114.1636&z=17${lit(theme)}`, theme);
      await page.getByRole("button", { name: "Show saved reels" }).filter({ visible: true }).click();
      const pin = page.getByRole("button", { name: KUNG_WO });
      await expect(pin).toBeVisible();
      await page.waitForTimeout(1500); // pins that overlapped at first have shoved apart and settled
      const home = await pin.boundingBox();
      if (!home) throw new Error("pin has no box");
      const cx = home.x + home.width / 2;
      const cy = home.y + home.height / 2;

      // Pull it far up: it follows on a rubber band that never passes ~90 px.
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      for (let i = 1; i <= 10; i++) await page.mouse.move(cx, cy - i * 40);
      const pulled = await pin.boundingBox();
      expect(cy - (pulled!.y + pulled!.height / 2)).toBeGreaterThan(60);
      expect(cy - (pulled!.y + pulled!.height / 2)).toBeLessThan(96);
      await expect(pin).toHaveClass(/is-gripped/);
      await shoot(page, `${where}-${theme}-drag`);
      await page.mouse.up();

      // Let go, it springs home, and the drag opened nothing.
      await expect.poll(async () => Math.abs(((await pin.boundingBox())?.y ?? 0) - home.y), { timeout: 4000 }).toBeLessThan(1.5);
      const panel = page.getByRole("region", { name: "Saved reels" }).filter({ visible: true });
      await expect(panel.getByRole("heading", { level: 2, name: "Kung Wo Beancurd Factory" })).toHaveCount(0);
      await shoot(page, `${where}-${theme}-settled`);

      await pin.click();
      await expect(panel.getByRole("heading", { level: 2, name: "Kung Wo Beancurd Factory" })).toBeVisible();
      await shoot(page, `${where}-${theme}-entry`);
    });
  }
}

for (const phone of [false, true]) {
  for (const theme of SHOTS ? (["day", "night"] as const) : (["day"] as const)) {
    const where = phone ? "phone" : "desktop";
    test(`a pin dragged into its neighbour shoves it aside, and both spring home (${where}, ${theme})`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "smoke", "The fixture basemap covers the layer");
      if (phone) await page.setViewportSize({ width: 390, height: 844 });
      // Zoom 16, between Kung Wo and Lau Sum Kee Noodle (~100 m apart): close enough for a pull to reach.
      await open(page, `/?lat=22.3312&lng=114.1633&z=16${lit(theme)}`, theme);
      await page.getByRole("button", { name: "Show saved reels" }).filter({ visible: true }).click();
      const pin = page.getByRole("button", { name: KUNG_WO });
      const neighbour = page.getByRole("button", { name: "Lau Sum Kee Noodle, Eat" });
      await expect(neighbour).toBeVisible();
      await page.waitForTimeout(1500);
      const centre = async (l: typeof pin) => {
        const b = await l.boundingBox();
        if (!b) throw new Error("pin has no box");
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      };
      const from = await centre(pin);
      const rest = await centre(neighbour);
      const d = Math.hypot(rest.x - from.x, rest.y - from.y);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      for (let i = 1; i <= 12; i++) await page.mouse.move(from.x + ((rest.x - from.x) / d) * i * 30, from.y + ((rest.y - from.y) / d) * i * 30);
      await page.waitForTimeout(300);
      const shoved = await centre(neighbour);
      const held = await centre(pin);
      expect(Math.hypot(shoved.x - rest.x, shoved.y - rest.y)).toBeGreaterThan(5);
      expect(Math.hypot(shoved.x - held.x, shoved.y - held.y)).toBeGreaterThan(26);
      await shoot(page, `${where}-${theme}-shove`);
      await page.mouse.up();
      await expect.poll(async () => { const c = await centre(neighbour); return Math.hypot(c.x - rest.x, c.y - rest.y); }, { timeout: 4000 }).toBeLessThan(1.5);
    });
  }
}

for (const phone of [false, true]) {
  for (const theme of SHOTS ? (["day", "night"] as const) : (["day"] as const)) {
    const where = phone ? "phone" : "desktop";
    test(`zoomed out the territories are hatched under the pins, credited, and explained by the map key (${where}, ${theme})`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "smoke", "The fixture basemap covers the layer");
      if (phone) await page.setViewportSize({ width: 390, height: 844 });
      await open(page, `/?lat=22.36&lng=114.13&z=${phone ? 9.6 : 10.4}${lit(theme)}`, theme);
      await page.getByRole("button", { name: "Show saved reels" }).filter({ visible: true }).click();
      const hatch = page.locator(".umbra-reel-territories path");
      await expect(hatch).toHaveCount(4);
      await expect(page.locator(".umbra-reel-territories")).toHaveCSS("opacity", "1");
      await expect(page.getByText("Districts: Home Affairs Department, HKSAR Government (DATA.GOV.HK)")).toBeVisible();
      // The pins and counts sit above the hatching: a count is what a tap at its centre reaches.
      const count = page.getByRole("button", { name: /saved places here/ }).first();
      const box = await count.boundingBox();
      const top = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label") ?? "", [box!.x + box!.width / 2, box!.y + box!.height / 2]);
      expect(top).toMatch(/saved places here/);
      await shoot(page, `${where}-${theme}-territories`);

      await page.getByRole("button", { name: "Map key" }).click();
      const key = page.getByRole("region", { name: "Map key" });
      await expect(key).toBeVisible();
      await expect(key).toContainText("Lantau & Islands");
      await expect(key).toContainText("Neighbourhood only");
      await expect(key).toBeInViewport({ ratio: 1 });
      // Nothing paints over the open key, the map controls included: it is the top element across its area.
      const covered = await key.evaluate((plate) => {
        const r = plate.getBoundingClientRect();
        const misses: string[] = [];
        for (const fx of [0.05, 0.5, 0.95])
          for (const fy of [0.05, 0.5, 0.95]) {
            const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
            if (!hit || !plate.contains(hit)) misses.push(`${fx},${fy}: ${hit?.className}`);
          }
        return misses;
      });
      expect(covered).toEqual([]);
      if (phone) {
        // The credit plate stays clear of the phone's control column.
        const credit = await page.locator(".umbra-reel-credit").boundingBox();
        const controls = await page.getByRole("button", { name: "Hide saved reels" }).filter({ visible: true }).boundingBox();
        expect(credit!.x + credit!.width).toBeLessThan(controls!.x);
      }
      await shoot(page, `${where}-${theme}-key`);
      await page.keyboard.press("Escape");
      await expect(key).toHaveCount(0);

      // By street zoom the hatching has gone, and the credit is back to the places alone.
      await page.goto(`/?lat=22.3301&lng=114.1625&z=16${lit(theme)}`);
      await expect(page.getByRole("button", { name: KUNG_WO })).toBeVisible();
      await expect(hatch).toHaveCount(0);
      await expect(page.getByText("Places © OpenStreetMap contributors")).toBeVisible();
    });
  }
}

test("with the panel torn off, a pin opens its entry in the window, and the wheel over the window scrolls it, not the map", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "smoke", "The fixture basemap covers the layer");
  await page.addInitScript(() =>
    localStorage.setItem("umbra:reelPanel", JSON.stringify({ mode: "floating", rect: { x: 700, y: 120, w: 420, h: 520 } })),
  );
  await open(page, at(17));
  await page.getByRole("button", { name: "Show saved reels" }).filter({ visible: true }).click();
  await page.getByRole("button", { name: KUNG_WO }).click();
  const win = page.locator(".umbra-dock-window");
  await expect(win.getByRole("heading", { level: 2, name: "Kung Wo Beancurd Factory" })).toBeVisible();
  await expect(page.locator("aside")).not.toBeInViewport();

  const zoom = () => page.evaluate(() => new URL(location.href).searchParams.get("z"));
  const before = await zoom();
  const scroller = win.locator("#reel-window-scroll");
  await page.mouse.move(900, 400);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await page.waitForTimeout(600);
  expect(await zoom()).toBe(before);
});


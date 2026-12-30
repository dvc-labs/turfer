// A wide screen in real browsers (wish (d) of the UI review of 3.9a): more
// columns where a screen has more blocks, never wider blocks alone. Ritten
// gets a third card with the month the calendar shows; Statistieken sets its
// four cards in a row, so the whole of it fits on one screen. A laptop of
// 1280 px keeps what it had, also when a wide window is made narrower, and so
// does a phone, which has no such width.
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test.ts";
import { goldenAccount, goldenToday } from "../tests/web/golden-account.ts";
import { network, rideOf } from "../tests/web/invented.ts";
import { errorsOf, playApi } from "./played.ts";

const wide = { width: 2048, height: 1152 };
const laptop = { width: 1280, height: 800 };

const boxOf = async (block: Locator) => {
  const box = await block.boundingBox();
  if (!box) throw new Error("not on the page");
  return box;
};
const topsOf = async (blocks: Locator) => Promise.all((await blocks.all()).map(async (block) => Math.round((await boxOf(block)).y)));
// Nothing sticks out: no scrolling sideways, every card inside the screen.
async function nothingSticksOut(page: Page) {
  const width = page.viewportSize()?.width ?? 0;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  for (const card of await page.locator("main .card").all()) {
    const box = await boxOf(card);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
  }
}
// The cards of Ritten: the list, the calendar, and the month where it shows.
const ridesCards = (page: Page) => page.locator("main .columns > .card, main .columns > .region > .card");
const statsCards = (page: Page) => page.locator("main .columns--narrow > *");

test("shows the month the calendar shows beside it on a wide screen, and nothing more on a laptop or a phone", async ({ page }, testInfo) => {
  const errors = errorsOf(page);
  const phone = testInfo.project.use.isMobile === true;
  if (!phone) await page.setViewportSize(wide);
  // Today in January, so that the calendar can go back to December, the
  // first month with rides.
  await playApi(page, { ...network, today: "2027-01-10", rides: [rideOf(1), rideOf(2, { planned_departure: "17:05", planned_arrival: "17:20" })] });
  await page.goto("/app/rides");
  await expect(page.getByRole("heading", { level: 2, name: "Kalender" })).toBeVisible();
  const month = page.locator("main .card").filter({ has: page.getByRole("heading", { level: 2, name: "januari 2027" }) });

  if (phone) {
    await expect(ridesCards(page)).toHaveCount(2);
    await expect(month).toHaveCount(0);
    await expect(page.locator("main .tile")).toHaveCount(0);
  } else {
    // Three cards side by side, the month the third: January has no ride.
    await expect(ridesCards(page)).toHaveCount(3);
    expect(new Set(await topsOf(ridesCards(page))).size).toBe(1);
    await expect(month).toContainText("Geen ritten in januari 2027.");
    await expect(month.getByRole("link", { name: "Alle cijfers in Statistieken" })).toHaveAttribute("href", "/app/stats");

    // It follows the calendar: December, in tiles two by two.
    await page.getByRole("button", { name: "Vorige maand" }).click();
    const before = page.locator("main .card").filter({ has: page.getByRole("heading", { level: 2, name: "december 2026" }) });
    await expect(before.locator(".tile__label")).toHaveText(["Ritten", "Totale reistijd", "Totale afstand", "Op tijd"]);
    await expect(before.locator(".tile__value").first()).toHaveText("2");
    const tiles = await topsOf(before.locator(".tile"));
    expect(tiles).toEqual([tiles[0], tiles[0], tiles[2], tiles[2]]);
    expect(tiles[2]).toBeGreaterThan(tiles[0] ?? 0);
    await nothingSticksOut(page);

    // A window made narrower, as wide as a laptop: two columns, as before.
    await page.setViewportSize(laptop);
    await expect(ridesCards(page)).toHaveCount(2);
    await expect(page.locator("main .tile")).toHaveCount(0);
  }
  await nothingSticksOut(page);
  expect(errors).toEqual([]);
});

test("sets the four cards of the statistics in a row on a wide screen, the whole on one screen, and two by two below that", async ({ page }, testInfo) => {
  const errors = errorsOf(page);
  const phone = testInfo.project.use.isMobile === true;
  if (!phone) await page.setViewportSize(wide);
  await playApi(page, { ...goldenAccount, today: goldenToday });
  await page.goto("/app/stats");
  await expect(page.locator(".tile").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(statsCards(page)).toHaveCount(4);

  if (!phone) {
    // The tiles stay four in a row; the cards stand in one row under them,
    // edge on edge with the tiles.
    const tiles = await Promise.all((await page.locator("main .tile").all()).map(boxOf));
    expect(new Set(tiles.slice(0, 4).map((tile) => Math.round(tile.y))).size).toBe(1);
    expect(tiles[4]?.y ?? 0).toBeGreaterThan(tiles[0]?.y ?? 0);
    const cards = await Promise.all((await statsCards(page).all()).map(boxOf));
    expect(new Set(cards.map((card) => Math.round(card.y))).size).toBe(1);
    expect(Math.round(cards[0]?.x ?? -1)).toBe(Math.round(tiles[0]?.x ?? 0));
    expect(Math.round((cards[3]?.x ?? 0) + (cards[3]?.width ?? 0))).toBe(Math.round((tiles[3]?.x ?? 0) + (tiles[3]?.width ?? 0)));
    // The whole of it on one screen.
    expect(Math.max(...cards.map((card) => card.y + card.height))).toBeLessThanOrEqual(wide.height);
    await nothingSticksOut(page);

    // A window made narrower, as wide as a laptop: two by two, as before.
    await page.setViewportSize(laptop);
    const pairs = await topsOf(statsCards(page));
    expect(pairs).toEqual([pairs[0], pairs[0], pairs[2], pairs[2]]);
  }
  // Never three and one: the second pair stands under the first.
  const tops = await topsOf(statsCards(page));
  expect(tops[2]).toBeGreaterThan(Math.max(tops[0] ?? 0, tops[1] ?? 0));
  await nothingSticksOut(page);
  expect(errors).toEqual([]);
});

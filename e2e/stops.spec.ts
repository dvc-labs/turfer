// The stops in a real browser, on every device: find a stop by part of its
// name, and see which lines stop there by one's own routes and rides. Only to
// read. The page, its files and its headers come from the real server, so no
// error may show, also none from the Content Security Policy; the API is
// played per test (e2e/played.ts).
import { expect, test } from "./test.ts";
import { lines, network, rideOf, routeOf, stopOf, stops } from "../tests/web/invented.ts";
import { errorsOf, playApi } from "./played.ts";

const longStop = "Teststad Jubileumlaan (Verenigde-Natieslaan)";

test("finds a stop by part of its name, shows which lines stop there, and fits the screen", async ({ page }) => {
  const errors = errorsOf(page);
  const long = stopOf(4, longStop);
  await playApi(page, {
    ...network,
    stops: [...network.stops, long],
    routes: [routeOf(1, lines.three.id, [stops.station.id, stops.market.id, long.id])],
    rides: [rideOf(1, { line_id: lines.seventy.id, from_stop_id: stops.station.id, to_stop_id: stops.church.id })],
    lineColors: [{ line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false }],
  });
  await page.goto("/app/rides");
  await page.getByRole("link", { name: "Haltes", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/stops$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Haltes");
  const said = page.locator("main [role=status]");
  await expect(said).toHaveText("4 haltes bekend. Typ een deel van een naam.");

  await page.getByRole("textbox", { name: "Halte zoeken" }).fill("teststad");
  const found = page.getByRole("list", { name: "Gevonden haltes" }).getByRole("listitem");
  await expect(said).toHaveText("3 haltes gevonden.");
  await expect(found).toHaveCount(3);
  await expect(found.filter({ hasText: longStop })).toContainText("Lijn 3");
  const station = found.filter({ hasText: "Teststad Station" });
  await expect(station).toContainText("Lijn 3");
  await expect(station).toContainText("Lijn 70a");
  await expect(station.locator(".line-badge").first()).toHaveCSS("background-color", "rgb(0, 86, 164)");
  // Only to read: nothing in the list to press.
  await expect(page.getByRole("list", { name: "Gevonden haltes" }).locator("a, button")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);

  const layout = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    title: document.querySelector("h1")?.getBoundingClientRect().height ?? Infinity,
  }));
  // Nothing sticks out to the side, so nobody scrolls sideways.
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
  // Sideways, the title must not eat the screen: at most a third of it.
  expect(layout.title).toBeLessThanOrEqual(layout.height / 3);
  // The header shows at the top, and the footnote at the end of the page.
  await expect(page.getByRole("banner")).toBeInViewport();
  const end = await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const footnote = document.querySelector("footer")?.getBoundingClientRect();
    return { top: footnote?.top ?? -1, bottom: footnote?.bottom ?? Infinity, height: window.innerHeight };
  });
  expect(end.top).toBeGreaterThanOrEqual(0);
  expect(end.bottom).toBeLessThanOrEqual(end.height + 1);

  await page.getByRole("textbox", { name: "Halte zoeken" }).fill("Zwijnaarde");
  await expect(said).toHaveText("Geen halte gevonden met “Zwijnaarde”.");
  await expect(found).toHaveCount(0);
  expect(errors).toEqual([]);
});

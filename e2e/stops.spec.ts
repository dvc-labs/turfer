// The stops in a real browser, on every device: find a stop by part of its
// name, and see which lines stop there by one's own routes and rides. Only to
// read. The page, its files and its headers come from the real server, so no
// error may show, also none from the Content Security Policy; the API is
// played per test (e2e/played.ts).
import { expect, test } from "./test.ts";
import { lineOf, lines, network, rideOf, routeOf, stopOf, stops } from "../tests/web/invented.ts";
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
  // Only to read: nothing in the list to press but the name of each stop.
  await expect(page.getByRole("list", { name: "Gevonden haltes" }).locator("button")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Gevonden haltes" }).getByRole("link")).toHaveText([longStop, "Teststad Markt", "Teststad Station"]);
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
  // The search is as wide as a form at most, also on a desktop (L5 of the
  // UI review of 3.9a: 1168 px).
  expect((await page.getByRole("textbox", { name: "Halte zoeken" }).boundingBox())?.width ?? Infinity).toBeLessThanOrEqual(720);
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

// The screen of one stop: its lines with their directions, the rides from
// and to it, and a new ride from there, which opens the ride form with the
// stop at Van and only the lines that stop there to pick quickly. It fits
// every device, upright and sideways.
test("opens the screen of a stop, and starts a ride from there", async ({ page }) => {
  const errors = errorsOf(page);
  const long = stopOf(4, longStop);
  const api = await playApi(page, {
    ...network,
    // A line that does not stop there, as a bus elsewhere in town.
    lines: [...network.lines, lineOf(4, "44")],
    stops: [...network.stops, long],
    routes: [routeOf(1, lines.three.id, [stops.station.id, long.id, stops.market.id])],
    rides: [rideOf(1, { line_id: lines.seventy.id, from_stop_id: long.id, to_stop_id: stops.church.id })],
  });
  await page.goto("/app/stops");
  await page.getByRole("textbox", { name: "Halte zoeken" }).fill("jubileum");
  await page.getByRole("link", { name: longStop }).click();
  await expect(page).toHaveURL(new RegExp(`/app/stops/stop\\?id=${long.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(longStop);
  const lineList = page.getByRole("list", { name: "Lijnen aan deze halte" }).getByRole("listitem");
  await expect(lineList).toHaveCount(2);
  await expect(lineList.first()).toContainText("Richting Teststad Markt");
  await expect(lineList.first()).toContainText("Volgende halte: Teststad Markt");
  await expect(lineList.last()).toContainText("Uit je ritten: geen route met deze halte");
  await expect(page.getByRole("list", { name: "Je ritten van en naar deze halte" }).getByRole("listitem")).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);

  const layout = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    title: document.querySelector("h1")?.getBoundingClientRect().height ?? Infinity,
  }));
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
  expect(layout.title).toBeLessThanOrEqual(layout.height / 3);
  const end = await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const footnote = document.querySelector("footer")?.getBoundingClientRect();
    return { top: footnote?.top ?? -1, bottom: footnote?.bottom ?? Infinity, height: window.innerHeight };
  });
  expect(end.top).toBeGreaterThanOrEqual(0);
  expect(end.bottom).toBeLessThanOrEqual(end.height + 1);

  await page.getByRole("link", { name: "Nieuwe rit vanaf hier" }).click();
  await expect(page).toHaveURL(/\/app\/rides\/new\?from=/);
  const field = (label: string) => page.locator("input").and(page.getByLabel(label, { exact: true }));
  await expect(field("Van (halte)")).toHaveValue(longStop);
  const quick = page.getByRole("group", { name: "Lijn snel kiezen" });
  await expect(quick.getByRole("radio")).toHaveCount(2);
  await expect(quick.getByRole("radio", { name: "Lijn 3" })).not.toBeChecked();
  await expect(quick.getByRole("radio", { name: "Lijn 70a" })).toBeAttached();
  await expect(field("Lijn")).toHaveValue("");
  await field("Lijn").fill("3");
  await field("Naar (halte)").fill("Teststad Markt");
  await field("Gepland vertrek").fill("1715");
  await page.getByRole("button", { name: "Rit opslaan" }).click();
  await expect(page).toHaveURL(/\/app\/rides$/);
  expect(api.state.rides.at(-1)).toMatchObject({ line_id: lines.three.id, from_stop_id: long.id, to_stop_id: stops.market.id });
  expect(errors).toEqual([]);
});

// Back goes to the screen the visitor came from: a stop opened in the
// statistics goes back to them, also after a reload, as the back button of
// the browser does. A stop opened by its address goes back to the stops.
test("goes back from a stop to the screen it was opened from, also after a reload", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, {
    ...network,
    routes: [routeOf(1, lines.three.id, [stops.station.id, stops.market.id, stops.church.id])],
    rides: [rideOf(1, { from_stop_id: stops.station.id, to_stop_id: stops.market.id })],
  });
  const title = page.getByRole("heading", { level: 1 });
  const back = page.getByRole("link", { name: "Terug" });
  await page.goto("/app/stats");
  await page.getByRole("list", { name: "Meest bezochte haltes" }).getByRole("link", { name: "Teststad Markt" }).click();
  await expect(title).toHaveText("Teststad Markt");
  await expect(back).toHaveAttribute("href", "/app/stats");
  // The skip link to the content is a step of its own in the history; the
  // way back stays, one step further.
  await page.locator(".skip-link").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);

  await page.evaluate(() => document.fonts.ready);
  await page.reload();
  await expect(title).toHaveText("Teststad Markt");
  await expect(back).toHaveAttribute("href", "/app/stats");
  await back.click();
  await expect(page).toHaveURL(/\/app\/stats$/);
  await expect(title).toHaveText("Statistieken");
  // Steps back in the history: forward is the stop again.
  await page.goForward();
  await expect(title).toHaveText("Teststad Markt");

  // A new step at the address of the stop, as from a bookmark: first
  // elsewhere, since a browser takes a load of the address on show as a
  // reload, which keeps the step.
  await page.evaluate(() => document.fonts.ready);
  await page.goto("/app/rides");
  await expect(title).toHaveText("Ritten");
  await page.evaluate(() => document.fonts.ready);
  await page.goto(`/app/stops/stop?id=${stops.market.id}`);
  await expect(title).toHaveText("Teststad Markt");
  await expect(back).toHaveAttribute("href", "/app/stops");
  await back.click();
  await expect(page).toHaveURL(/\/app\/stops$/);
  await expect(back).toHaveAttribute("href", "/app/rides");
  // That Back was a step of its own: the back button of the browser
  // returns to the stop.
  await page.goBack();
  await expect(title).toHaveText("Teststad Markt");
  expect(errors).toEqual([]);
});

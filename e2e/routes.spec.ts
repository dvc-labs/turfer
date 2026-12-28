// The route maker in a real browser, on every device: making a route,
// moving a stop and changing a segment, wiping a route and bringing it back,
// and the stops of the line beside the ride form on a wide screen only. The
// page, its files and its headers come from the real server, so no error may
// show, also none from the Content Security Policy; the API is played per
// test (e2e/played.ts).
import type { Page } from "@playwright/test";
import { expect, test } from "./test.ts";
import { lineOf, lines, network, rideOf, routeOf, segmentOf, stopOf, stops } from "../tests/web/invented.ts";
import { errorsOf, playApi } from "./played.ts";

const longStop = "Teststad Jubileumlaan (Verenigde-Natieslaan)";
// The field itself: the list of a field to type in carries the same name.
const field = (page: Page, label: string) => page.locator("input").and(page.getByLabel(label, { exact: true }));
async function fill(page: Page, label: string, value: string) {
  await field(page, label).fill(value);
  await field(page, label).press("Tab");
}
// A stop typed and added with Enter, as a visitor on a keyboard does.
async function addStop(page: Page, name: string) {
  await field(page, "Halte toevoegen").fill(name);
  await field(page, "Halte toevoegen").press("Escape");
  await field(page, "Halte toevoegen").press("Enter");
  await expect(page.locator(".route-stops__name").filter({ hasText: name })).toBeVisible();
}
const stopNames = (page: Page) => page.locator(".route-stops__name");
const distance = (page: Page, from: string, to: string) => field(page, `Afstand van ${from} naar ${to}, in km`);

const route = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, stops.church.id]);
const segments = [segmentOf(stops.station.id, stops.market.id, 800, 120), segmentOf(stops.market.id, stops.church.id, 1200, 0)];

test("makes a route: a new line, its stops and the segments between them", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, network);
  await page.goto("/app/rides");
  await page.getByRole("link", { name: "Routes" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Routes");
  await expect(page.getByRole("heading", { name: "Nog geen routes" })).toBeVisible();

  await page.getByRole("link", { name: "Nieuwe route" }).click();
  await expect(page).toHaveURL(/\/app\/routes\/new$/);
  await fill(page, "Lijn", "34");
  await page.getByText("Tram", { exact: true }).click();
  await addStop(page, "Teststad Station");
  await addStop(page, longStop);
  await addStop(page, "Voorbeeldgem Kerk");
  await expect(stopNames(page)).toHaveText(["Teststad Station", longStop, "Voorbeeldgem Kerk"]);
  await fill(page, `Afstand van Teststad Station naar ${longStop}, in km`, "0,6");
  await fill(page, `Rittijd van Teststad Station naar ${longStop}, in minuten`, "2");
  await expect(page.getByText("3 haltes · nog 1 stukje zonder afstand · nog 1 stukje zonder rittijd")).toBeVisible();
  await page.getByRole("button", { name: "Route opslaan" }).click();

  await expect(page).toHaveURL(/\/app\/routes$/);
  await expect(page.getByRole("status").filter({ hasText: "Route bewaard" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Teststad Station →naar Voorbeeldgem Kerk" })).toContainText("3 haltes");
  expect(api.state.lines.at(-1)).toMatchObject({ public_number: "34", mode: "tram" });
  expect(api.state.routes).toHaveLength(1);
  expect(api.state.routes[0]?.stop_ids).toHaveLength(3);
  expect(api.state.segments).toMatchObject([{ distance_m: 600, duration_s: 120 }]);
  expect(errors).toEqual([]);
});

test("moves a stop with up and down, and changes a segment", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, { ...network, routes: [structuredClone(route)], segments: structuredClone(segments) });
  await page.goto("/app/routes");
  await page.getByRole("listitem").filter({ hasText: "Teststad Station" }).getByRole("link", { name: "Bewerk" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Route van lijn 3");
  await expect(stopNames(page)).toHaveText(["Teststad Station", "Teststad Markt", "Voorbeeldgem Kerk"]);
  await expect(distance(page, "Teststad Station", "Teststad Markt")).toHaveValue("0,8");

  await page.getByRole("button", { name: "Voorbeeldgem Kerk omhoog" }).click();
  await expect(stopNames(page)).toHaveText(["Teststad Station", "Voorbeeldgem Kerk", "Teststad Markt"]);
  // The keyboard stays on the stop that moved.
  await expect(page.getByRole("button", { name: "Voorbeeldgem Kerk omhoog" })).toBeFocused();
  // The pair that came together has no segment yet: empty, and it says so.
  await expect(distance(page, "Teststad Station", "Voorbeeldgem Kerk")).toHaveValue("");
  await expect(page.getByText("Nog in te vullen")).toBeVisible();
  await fill(page, "Afstand van Teststad Station naar Voorbeeldgem Kerk, in km", "1,9");
  await fill(page, "Rittijd van Teststad Station naar Voorbeeldgem Kerk, in minuten", "4");
  // A segment that exists, changed.
  await fill(page, "Rittijd van Teststad Markt naar Voorbeeldgem Kerk, in minuten", "1");
  await expect(page.getByText("3 haltes · 3,1 km · 5 min")).toBeVisible();
  await page.getByRole("button", { name: "Route opslaan" }).click();

  await expect(page).toHaveURL(/\/app\/routes$/);
  await expect(page.getByRole("listitem").filter({ hasText: "Teststad Station →naar Teststad Markt" })).toContainText("3 haltes · 3,1 km · 5 min");
  expect(api.state.routes[0]?.stop_ids).toEqual([stops.station.id, stops.church.id, stops.market.id]);
  expect(api.state.segments.map((segment) => [segment.distance_m, segment.duration_s])).toEqual([
    [800, 120],
    [1200, 60],
    [1900, 240],
  ]);
  expect(errors).toEqual([]);
});

// A colour picked for the line shows on its badge at once, in the route
// maker and in the quick choice of the ride form; only keeping writes it.
test("shows a picked colour on the badge of the line at once, and keeps it only on save", async ({ page }) => {
  const errors = errorsOf(page);
  const blue = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
  const api = await playApi(page, { ...network, routes: [structuredClone(route)], segments: structuredClone(segments), lineColors: [blue] });
  await page.goto(`/app/routes/edit?id=${route.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Route van lijn 3");
  const badge = page.locator("main .line-badge");
  await expect(badge).toHaveCSS("background-color", "rgb(0, 86, 164)");

  await page.getByRole("group", { name: "Kleur van de lijn" }).locator("label").filter({ hasText: "Rood" }).click();
  await expect(badge).toHaveCSS("background-color", "rgb(228, 5, 33)");
  expect(api.state.lineColors).toMatchObject([{ color: "#0056A4" }]);
  await page.getByRole("button", { name: "Route opslaan" }).click();
  await expect(page).toHaveURL(/\/app\/routes$/);
  expect(api.state.lineColors).toMatchObject([{ color: "#E40521" }]);

  // The ride form: the badge of line 3 in the quick choice follows a pick.
  await page.goto("/app/rides/new");
  const quick = page.getByRole("group", { name: "Lijn snel kiezen" }).locator(".line-badge", { hasText: /^3Lijn 3$/ });
  await expect(quick).toHaveCSS("background-color", "rgb(228, 5, 33)");
  await page.getByRole("group", { name: "Lijn snel kiezen" }).locator("label").filter({ hasText: /^3Lijn 3$/ }).click();
  await page.locator("summary").filter({ hasText: "Kleur van de lijn" }).click();
  await page.getByRole("group", { name: "Kleur van de lijn" }).locator("label").filter({ hasText: "Donkerblauw" }).click();
  await expect(quick).toHaveCSS("background-color", "rgb(0, 86, 164)");
  expect(api.state.lineColors).toMatchObject([{ color: "#E40521" }]);
  expect(errors).toEqual([]);
});

test("wipes a route at once, and brings the same route back", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, { ...network, routes: [structuredClone(route)], segments });
  await page.goto("/app/routes");
  await page.getByRole("listitem").filter({ hasText: "Teststad Station" }).getByRole("button", { name: "Wis" }).click();
  await expect(page.getByRole("heading", { name: "Nog geen routes" })).toBeVisible();

  await page.getByRole("button", { name: "Ongedaan maken" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Route teruggezet" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Teststad Station" })).toBeVisible();
  expect(api.state.routes).toMatchObject([{ id: route.id, deleted: false }]);
  expect(errors).toEqual([]);
});

// A line and a stop that the ride form made, on no route: wiped under the
// routes once no ride uses them, and brought back (step 3.9).
test("wipes a line and a stop that no route uses, and brings them back", async ({ page }) => {
  const errors = errorsOf(page);
  const four = lineOf(3, "4");
  const bridge = stopOf(4, "Teststad Brug");
  const api = await playApi(page, { lines: [...network.lines, four], stops: [...network.stops, bridge], routes: [structuredClone(route)], segments });
  await page.goto("/app/routes");
  await expect(page.getByRole("heading", { name: "Lijnen en haltes zonder route" })).toBeVisible();
  const linesOf = page.getByRole("list", { name: "Lijnen zonder route" }).getByRole("listitem");
  const stopsOf = page.getByRole("list", { name: "Haltes zonder route" }).getByRole("listitem");
  await expect(linesOf).toHaveCount(2);

  await linesOf.first().getByRole("button", { name: "Wis" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Lijn gewist" })).toBeVisible();
  await expect(linesOf).toHaveCount(1);
  await page.getByRole("button", { name: "Ongedaan maken" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Lijn teruggezet" })).toBeVisible();
  await expect(linesOf).toHaveCount(2);

  await stopsOf.filter({ hasText: "Teststad Brug" }).getByRole("button", { name: "Wis" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Halte gewist" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Haltes zonder route" })).toHaveCount(0);
  expect(api.state.lines.find((line) => line.id === four.id)).toMatchObject({ deleted: false });
  expect(api.state.stops.find((stop) => stop.id === bridge.id)).toMatchObject({ deleted: true });
  expect(errors).toEqual([]);
});

// Beside the ride form when two columns fit, never on a phone, where it
// would only make the page longer.
test("shows the stops of the line beside the ride form on a wide screen only", async ({ page }, testInfo) => {
  const errors = errorsOf(page);
  await playApi(page, { ...network, routes: [structuredClone(route)], segments });
  await page.goto("/app/rides/new");
  await fill(page, "Lijn", "3");

  const overview = page.getByRole("list", { name: "Haltes van lijn 3" });
  if (testInfo.project.use.isMobile) {
    await expect(page.getByRole("button", { name: "Rit opslaan" })).toBeVisible();
    await expect(overview).toHaveCount(0);
  } else {
    await expect(overview).toBeVisible();
    await expect(overview.locator(".route-stops__name")).toHaveText(["Teststad Station", "Teststad Markt", "Voorbeeldgem Kerk"]);
    // Side by side: the overview starts where the form starts.
    const [form, list] = [await page.locator("main form").boundingBox(), await overview.boundingBox()];
    expect(list!.x).toBeGreaterThan(form!.x + form!.width);
  }
  expect(errors).toEqual([]);
});

// The route maker with a stop name as long as they get and many stops:
// nothing sticks out to the side, the title leaves room, and the footnote is
// there at the end of the page.
const long = stopOf(7, longStop);
const many = routeOf(2, lines.three.id, [stops.station.id, long.id, stops.market.id, stops.church.id]);
// Under the routes, a line and a stop with a long name that no route uses,
// one of them in a ride, so that its row says why it cannot be wiped yet.
const looseStop = stopOf(8, "Teststad Koning Albert I-laan (Sint-Pietersstation)");
const looseLine = lineOf(3, "4");
const longNetwork = {
  ...network,
  lines: [...network.lines, looseLine],
  stops: [...network.stops, long, looseStop],
  rides: [rideOf(1, { line_id: looseLine.id, from_stop_id: looseStop.id, to_stop_id: stops.station.id })],
};

for (const [name, address, ready] of [
  ["the routes", "/app/routes", "Nieuwe route"],
  ["the route maker", `/app/routes/edit?id=${many.id}`, "Route opslaan"],
] as const) {
  test(`fits the screen, upright and sideways: ${name}`, async ({ page }) => {
    const errors = errorsOf(page);
    await playApi(page, { ...longNetwork, routes: [many], segments });
    await page.goto(address);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(ready, { exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const layout = await page.evaluate(() => {
      const box = (selector: string) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`No ${selector}`);
        return element.getBoundingClientRect();
      };
      const controls = [...document.querySelectorAll("main input:not(.visually-hidden):not([type=hidden]), main button, main a, main label, main p")]
        .map((control) => control.getBoundingClientRect())
        .filter((rect) => rect.width > 0);
      return {
        width: window.innerWidth,
        height: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        title: box("h1").height,
        left: Math.min(...controls.map((rect) => rect.left)),
        right: Math.max(...controls.map((rect) => rect.right)),
      };
    });

    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
    expect(layout.left).toBeGreaterThanOrEqual(0);
    expect(layout.right).toBeLessThanOrEqual(layout.width);
    expect(layout.title).toBeLessThanOrEqual(layout.height / 3);
    await expect(page.getByRole("banner")).toBeInViewport();
    const end = await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      const footnote = document.querySelector("footer")?.getBoundingClientRect();
      return { top: footnote?.top ?? -1, bottom: footnote?.bottom ?? Infinity, height: window.innerHeight };
    });
    expect(end.top).toBeGreaterThanOrEqual(0);
    expect(end.bottom).toBeLessThanOrEqual(end.height + 1);
    expect(errors).toEqual([]);
  });
}

// For the eye: the screens in each theme, kept with the test results. The
// picture is the last step, after the check that the page gave no error.
for (const theme of ["light", "dark", "oled"] as const) {
  for (const [name, address, ready] of [
    ["routes", "/app/routes", "Nieuwe route"],
    ["route-maker", `/app/routes/edit?id=${many.id}`, "Route opslaan"],
  ] as const) {
    test(`shows ${name} in the ${theme} theme`, async ({ page }, testInfo) => {
      const errors = errorsOf(page);
      await playApi(page, {
        ...longNetwork,
        routes: [many, routeOf(3, lines.seventy.id, [stops.church.id, stops.station.id])],
        segments,
        me: { locale: "nl", theme, share_dashboard: false, version: 1 },
        lineColors: [
          { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false },
          { line_id: lines.seventy.id, color: "#15882E", version: 51, deleted: false },
        ],
      });
      await page.goto(address);
      await expect(page.getByText(ready, { exact: true })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.evaluate(() => document.fonts.ready);
      expect(errors).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`${name}-${theme}.png`), fullPage: true });
    });
  }
}

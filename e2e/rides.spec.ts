// The rides in a real browser, on every device: logging a ride, changing it,
// wiping it and bringing it back, the calendar, and what the form says when a
// ride cannot be kept. The page, its files and its headers come from the real
// server, so no error may show, also none from the Content Security Policy;
// the API is played per test (e2e/played.ts).
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test.ts";
import { lines, network, rideOf, routeOf, segmentOf, stopOf, stops, today } from "../tests/web/invented.ts";
import type { PlayedOptions } from "../tests/web/played-api.ts";
import { errorsOf, playApi } from "./played.ts";

const longStop = "Teststad Jubileumlaan (Verenigde-Natieslaan)";

const row = (page: Page, text: string) => page.getByRole("listitem").filter({ hasText: text });
// The field itself: the list of a field to type in carries the same name.
const field = (page: Page, label: string) => page.locator("input").and(page.getByLabel(label, { exact: true }));
// Typed and left, as a visitor does: the field tidies what was typed.
async function fill(page: Page, label: string, value: string) {
  await field(page, label).fill(value);
  await field(page, label).press("Tab");
}

async function ridesShown(page: Page) {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ritten");
  await expect(page.locator(".page-action").getByRole("link", { name: "Nieuwe rit" })).toBeVisible();
}

test("logs a ride, with a line and stops that are new", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page);
  await page.goto("/app/rides");
  await ridesShown(page);
  await expect(page.getByRole("heading", { name: "Nog geen ritten" })).toBeVisible();

  // The empty list offers the first ride itself, where its sentence names it
  // (M4 of the UI review of 3.9a), beside the main action of the screen.
  const empty = page.locator(".empty-state");
  await expect(empty.getByRole("link", { name: "Nieuwe rit" })).toBeInViewport();
  await empty.getByRole("link", { name: "Nieuwe rit" }).click();
  await expect(page).toHaveURL(/\/app\/rides\/new$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nieuwe rit");
  await expect(field(page, "Datum")).toHaveValue("21/12/2026");

  await fill(page, "Lijn", "34");
  await page.getByText("Tram", { exact: true }).click();
  await fill(page, "Van (halte)", "Teststad Station");
  await fill(page, "Naar (halte)", longStop);
  await fill(page, "Gepland vertrek", "742");
  await expect(field(page, "Gepland vertrek")).toHaveValue("07:42");
  await fill(page, "Geplande aankomst", "7:51");
  await expect(page.getByText("Reistijd: 9 min.")).toBeVisible();
  await fill(page, "Afstand in km (optioneel)", "2,1");
  await page.getByRole("button", { name: "Rit opslaan" }).click();

  await expect(page).toHaveURL(/\/app\/rides$/);
  await expect(page.getByRole("status").filter({ hasText: "Rit bewaard" })).toBeVisible();
  await expect(row(page, `Teststad Station →naar ${longStop}`)).toContainText("07:42 tot 07:51 · 9 min · 2,1 km");
  await expect(row(page, longStop)).toContainText("ma 21/12");
  expect(api.state.lines.map((line) => [line.public_number, line.mode])).toEqual([["34", "tram"]]);
  expect(api.state.stops.map((stop) => stop.name)).toEqual(["Teststad Station", longStop]);
  expect(api.state.rides).toMatchObject([{ service_date: today, planned_departure: "07:42", planned_arrival: "07:51", distance_m: 2100, wallet_item_id: null }]);
  expect(errors).toEqual([]);
});

// Typed on a keypad of digits, as on a phone: the colon comes as soon as the
// digits make a time, before the field is left. A new ride starts on time.
// Two fields side by side line up their controls, however long their
// labels (M2 of the UI review of 3.9a): "Vertraging bij aankomst in minuten
// (optioneel)" took two lines on a wide screen and put the two delays 21 px
// apart.
test("lines up the controls of the fields that stand side by side in the form", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, { ...network });
  await page.goto("/app/rides/new");
  await expect(field(page, "Datum")).toHaveValue("21/12/2026");

  const fields = await page.locator(".form__fields > .field").evaluateAll((all) =>
    all.map((each) => ({ top: Math.round(each.getBoundingClientRect().top), left: Math.round(each.getBoundingClientRect().left), control: Math.round(each.querySelector(".field__control")?.getBoundingClientRect().top ?? -1) })),
  );
  const rows = Map.groupBy(fields, (each) => each.top);
  for (const [top, row] of rows) {
    expect(new Set(row.map((each) => each.control)).size, `the controls of the row at ${top}`).toBe(1);
  }
  // Where the form has two columns, the two delays stand side by side.
  const delays = await Promise.all(["Vertraging bij vertrek in minuten (optioneel)", "Vertraging bij aankomst in minuten (optioneel)"].map((label) => field(page, label).boundingBox()));
  if (delays[0] && delays[1] && delays[0].x !== delays[1].x) expect(Math.round(delays[0].y)).toBe(Math.round(delays[1].y));
  expect(errors).toEqual([]);
});

test("shows the colon while a time is typed, and starts a new ride on time", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, network);
  await page.goto("/app/rides/new");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nieuwe rit");

  await field(page, "Gepland vertrek").click();
  await page.keyboard.type("0224");
  await expect(field(page, "Gepland vertrek")).toHaveValue("02:24");
  await expect(field(page, "Gepland vertrek")).toBeFocused();
  await field(page, "Geplande aankomst").click();
  await page.keyboard.type("742");
  await expect(field(page, "Geplande aankomst")).toHaveValue("7:42");
  await page.keyboard.press("Tab");
  await expect(field(page, "Geplande aankomst")).toHaveValue("07:42");
  // The screen heard both times, also in Safari: from 02:24 to 07:42.
  await expect(page.getByText("Reistijd: 5 u 18 min.")).toBeVisible();
  await expect(field(page, "Vertraging bij vertrek in minuten (optioneel)")).toHaveValue("0");
  await expect(field(page, "Vertraging bij aankomst in minuten (optioneel)")).toHaveValue("0");
  expect(errors).toEqual([]);
});

test("changes a ride", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, { ...network, rides: [rideOf(1)] });
  await page.goto("/app/rides");
  await row(page, "Teststad Station →naar Teststad Markt").getByRole("link", { name: "Bewerk" }).click();

  await expect(page).toHaveURL(/\/app\/rides\/edit\?id=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rit bewerken");
  await expect(field(page, "Lijn")).toHaveValue("3");
  await expect(field(page, "Van (halte)")).toHaveValue("Teststad Station");
  await fill(page, "Geplande aankomst", "755");
  await fill(page, "Notitie (optioneel)", "Druk");
  await page.getByRole("button", { name: "Wijziging opslaan" }).click();

  await expect(page).toHaveURL(/\/app\/rides$/);
  await expect(row(page, "Teststad Station →naar Teststad Markt")).toContainText("07:42 tot 07:55 · 13 min · 2,1 km · Druk");
  expect(api.state.rides).toHaveLength(1);
  expect(api.state.rides[0]).toMatchObject({ id: rideOf(1).id, planned_arrival: "07:55", note: "Druk" });
  expect(errors).toEqual([]);
});

// No screen shows wiped rides: an undo that failed is offered again, from a
// message that stays until it is closed.
test("offers an undo again when it got no answer, and brings the same ride back then", async ({ page }) => {
  // The browser writes the failed request to the console itself.
  const errors = errorsOf(page, [/Failed to load resource/i, /\/v1\/rides\//]);
  const api = await playApi(page, { ...network, rides: [rideOf(1), rideOf(2, { planned_departure: "17:05", planned_arrival: "17:20" })] });
  await page.goto("/app/rides");
  await row(page, "07:42").getByRole("button", { name: "Wis" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(1);

  api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
  await page.getByRole("status").filter({ hasText: "Rit gewist" }).getByRole("button", { name: "Ongedaan maken" }).click();
  // Not sure is a warning (orange), said politely.
  const failed = page.getByRole("status").filter({ hasText: "Het is niet zeker of de rit teruggezet is" });
  await expect(failed).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveCount(1);
  // Inside the screen, on a phone held either way as well.
  const box = await failed.boundingBox();
  const screen = page.viewportSize();
  expect(box && screen && box.x >= 0 && box.x + box.width <= screen.width && box.y + box.height <= screen.height).toBe(true);

  delete api.hooks.before;
  await failed.getByRole("button", { name: "Opnieuw proberen" }).click();

  await expect(page.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("status").filter({ hasText: "Rit teruggezet" })).toBeVisible();
  expect(api.state.rides.filter((ride) => !ride.deleted)).toHaveLength(2);
  expect(errors).toEqual([]);
});

test("wipes a ride and brings the same ride back", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, { ...network, rides: [rideOf(1), rideOf(2, { planned_departure: "17:05", planned_arrival: "17:20" })] });
  await page.goto("/app/rides");
  await expect(page.getByRole("listitem")).toHaveCount(2);

  await row(page, "07:42").getByRole("button", { name: "Wis" }).click();

  await expect(page.getByRole("listitem")).toHaveCount(1);
  const message = page.getByRole("status").filter({ hasText: "Rit gewist" });
  await expect(message).toBeVisible();
  expect(api.state.rides.find((ride) => ride.id === rideOf(1).id)?.deleted).toBe(true);

  await message.getByRole("button", { name: "Ongedaan maken" }).click();

  await expect(page.getByRole("listitem")).toHaveCount(2);
  await expect(row(page, "07:42")).toBeVisible();
  // The same ride, not a new one.
  expect(api.state.rides).toHaveLength(2);
  expect(api.state.rides.find((ride) => ride.id === rideOf(1).id)?.deleted).toBe(false);
  expect(errors).toEqual([]);
});

// H1 of the UI review of 3.9a: after Wis the keyboard fell to the page, and
// the undo was some 29 presses of Tab away and gone after its time. With the
// keyboard a wipe could not be undone, and a wiped ride lost its note.
test("keeps the keyboard on the list after a wipe, and undoes it with the keyboard", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, {
    ...network,
    rides: [rideOf(1), rideOf(2, { planned_departure: "17:05", planned_arrival: "17:20" }), rideOf(3, { planned_departure: "18:10", planned_arrival: "18:20" })],
  });
  await page.goto("/app/rides");
  await expect(page.getByRole("listitem")).toHaveCount(3);

  // The keyboard goes to the undo, which says what it undoes.
  await row(page, "17:05").getByRole("button", { name: "Wis" }).focus();
  await page.keyboard.press("Enter");
  const undo = page.getByRole("status").filter({ hasText: "Rit gewist" }).getByRole("button", { name: "Ongedaan maken" });
  await expect(undo).toBeFocused();
  await expect(undo).toHaveAccessibleDescription("Rit gewist");
  await expect(page.getByRole("listitem")).toHaveCount(2);

  // Closed with Escape, the keyboard is on Wis of the ride that took the
  // place of the wiped one.
  await page.keyboard.press("Escape");
  await expect(row(page, "07:42").getByRole("button", { name: "Wis" })).toBeFocused();

  // Wiped again, and undone with the keyboard: the keyboard is on Wis of the
  // ride that came back.
  await page.keyboard.press("Enter");
  await expect(undo).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("status").filter({ hasText: "Rit teruggezet" })).toBeVisible();
  await expect(row(page, "07:42").getByRole("button", { name: "Wis" })).toBeFocused();
  expect(api.state.rides.filter((ride) => !ride.deleted).map((ride) => ride.planned_departure)).toEqual(["07:42", "18:10"]);

  // The last ride gone, the keyboard is on the heading of the list.
  await row(page, "18:10").getByRole("button", { name: "Wis" }).focus();
  await page.keyboard.press("Enter");
  await expect(undo).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(row(page, "07:42").getByRole("button", { name: "Wis" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(undo).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Alle ritten" })).toBeFocused();
  expect(errors).toEqual([]);
});

// A wipe while the message of the last one stands counts along: one undo
// brings both back.
test("wipes two rides in a row and brings both back with one undo", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, { ...network, rides: [rideOf(1), rideOf(2, { planned_departure: "17:05", planned_arrival: "17:20" })] });
  await page.goto("/app/rides");
  await expect(page.getByRole("listitem")).toHaveCount(2);

  await row(page, "07:42").getByRole("button", { name: "Wis" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Rit gewist" })).toBeVisible();
  await row(page, "17:05").getByRole("button", { name: "Wis" }).click();
  const message = page.getByRole("status").filter({ hasText: "2 ritten gewist" });
  await expect(message).toBeVisible();
  await expect(page.locator(".toast")).toHaveCount(1);

  await message.getByRole("button", { name: "Ongedaan maken" }).click();

  await expect(page.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("status").filter({ hasText: "2 ritten teruggezet" })).toBeVisible();
  expect(api.state.rides.filter((ride) => !ride.deleted)).toHaveLength(2);
  expect(errors).toEqual([]);
});

test("shows the message of a wiped ride for a few seconds only", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, { ...network, rides: [rideOf(1)] });
  await page.goto("/app/rides");
  await row(page, "07:42").getByRole("button", { name: "Wis" }).click();

  const message = page.getByRole("status").filter({ hasText: "Rit gewist" });
  await expect(message).toBeVisible();
  // Out of the way of the pointer, so the message does not wait for it.
  await page.mouse.move(0, 0);
  await expect(message).toBeHidden({ timeout: 10_000 });
  await expect(page.getByRole("heading", { name: "Nog geen ritten" })).toBeVisible();
  expect(api.state.rides[0]?.deleted).toBe(true);
  expect(errors).toEqual([]);
});

// Once the list hears that nobody is signed in any more, sign-in takes its
// place at the same address. A wipe that came through before, and whose
// answer comes only then, says and draws nothing over sign-in.
test("says nothing over sign-in of a wipe whose answer comes once the session is gone", async ({ page }) => {
  // The browser writes the refusal to the console itself.
  const errors = errorsOf(page, [/Failed to load resource/i]);
  const api = await playApi(page, { ...network, rides: [rideOf(1), rideOf(2, { planned_departure: "17:05", planned_arrival: "17:20" })] });
  await page.goto("/app/rides");
  await expect(page.getByRole("listitem")).toHaveCount(2);
  const answered: (() => void)[] = [];
  api.hooks.answered = (request) => (request.method === "DELETE" ? new Promise<void>((resolve) => answered.push(resolve)) : undefined);
  await row(page, "07:42").getByRole("button", { name: "Wis" }).click();
  await expect.poll(() => answered.length).toBe(1);
  delete api.hooks.answered;

  api.state.signedIn = false;
  await row(page, "17:05").getByRole("button", { name: "Wis" }).click();
  await expect(page.getByRole("button", { name: "Aanmelden met Google" })).toBeVisible();
  const late = page.waitForResponse((response) => response.request().method() === "DELETE" && response.status() === 200);
  answered[0]?.();
  await late;
  // Time for the page to do what it would with the answer.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));

  expect(api.state.rides.find((ride) => ride.id === rideOf(1).id)?.deleted).toBe(true);
  await expect(page.getByRole("button", { name: "Aanmelden met Google" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Rit gewist" })).toHaveCount(0);
  await expect(page.getByRole("listitem")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("starts the return of a ride from the ride the other way round", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, { ...network, rides: [rideOf(1, { service_date: "2026-12-18" })] });
  await page.goto("/app/rides");
  await page.getByRole("link", { name: "Terugrit" }).click();

  await expect(page).toHaveURL(/\/app\/rides\/new\?return=/);
  await expect(field(page, "Van (halte)")).toHaveValue("Teststad Markt");
  await expect(field(page, "Naar (halte)")).toHaveValue("Teststad Station");
  await expect(field(page, "Afstand in km (optioneel)")).toHaveValue("2,1");
  await expect(page.getByText("Eerder ingevuld op dit traject.")).toBeVisible();
  expect(errors).toEqual([]);
});

// A route each way, and the way back runs along other stops, as through a
// one-way street: the arrival is there as soon as the departure is typed,
// and the distance with it, from the route that runs the way of the ride (a
// report on staging in step 3.9).
test("fills in the arrival and the distance from the route that runs the way of the ride, while the departure is typed", async ({ page }) => {
  const errors = errorsOf(page);
  const bridge = stopOf(4, "Teststad Brug");
  const there = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, stops.church.id]);
  const back = routeOf(2, lines.three.id, [stops.church.id, bridge.id, stops.station.id]);
  const api = await playApi(page, {
    ...network,
    stops: [...network.stops, bridge],
    routes: [there, back],
    segments: [
      segmentOf(stops.station.id, stops.market.id, 800, 120, 61),
      segmentOf(stops.market.id, stops.church.id, 1200, 180, 62),
      segmentOf(stops.church.id, bridge.id, 700, 90, 63),
      segmentOf(bridge.id, stops.station.id, 900, 150, 64),
    ],
  });
  await page.goto("/app/rides/new");
  await fill(page, "Lijn", "3");
  await fill(page, "Van (halte)", "Voorbeeldgem Kerk");
  await fill(page, "Naar (halte)", "Teststad Station");

  // Typed, and not left.
  await field(page, "Gepland vertrek").pressSequentially("742");
  await expect(field(page, "Gepland vertrek")).toBeFocused();
  await expect(field(page, "Geplande aankomst")).toHaveValue("07:46");
  await expect(field(page, "Afstand in km (optioneel)")).toHaveValue("1,6");
  await expect(page.getByText("Aankomst ingevuld uit je route van lijn 3 (4 min).")).toBeVisible();
  await expect(page.getByText("Uit je route van lijn 3: 2 stukjes opgeteld.")).toBeVisible();

  await page.getByRole("button", { name: "Rit opslaan" }).click();
  await expect(page).toHaveURL(/\/app\/rides$/);
  expect(api.state.rides).toMatchObject([{ planned_departure: "07:42", planned_arrival: "07:46", distance_m: 1600, route_id: back.id }]);
  expect(errors).toEqual([]);
});

// Once a line is chosen, the lists offer the stops of its routes in the
// order of the route, and at Naar the stops after the boarding stop, each
// direction under the stop it ends at. Another stop, such as a detour, is
// found by typing. The open lists stay inside the screen on every device,
// also on a phone held sideways.
test("offers the stops of the line in the order of its routes, and the stops after the boarding stop each way", async ({ page }) => {
  const errors = errorsOf(page);
  const bridge = stopOf(4, "Teststad Brug");
  const mill = stopOf(5, "Teststad Molenstraat");
  const detour = stopOf(6, longStop);
  // The bridge lies only on the way there, the mill only on the way back.
  // The route back comes first in the book; the list follows the routes as
  // their screen shows them, by the name of their first stop.
  const there = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, bridge.id, stops.church.id]);
  const back = routeOf(2, lines.three.id, [stops.church.id, mill.id, stops.market.id, stops.station.id], { version: 290 });
  const api = await playApi(page, { ...network, stops: [...network.stops, bridge, mill, detour], routes: [back, there] });
  const inside = async (list: Locator) => {
    const box = await list.boundingBox();
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  };
  await page.goto("/app/rides/new");
  await page.getByRole("group", { name: "Lijn snel kiezen" }).locator("label").filter({ hasText: "Lijn 3" }).click();

  const from = field(page, "Van (halte)");
  const fromList = page.getByRole("listbox", { name: "Van (halte)" });
  await from.focus();
  await page.keyboard.press("ArrowDown");
  await expect(fromList.getByRole("group", { name: "Haltes van lijn 3" }).getByRole("option")).toHaveText([
    "Teststad Station",
    "Teststad Markt",
    "Teststad Molenstraat",
    "Teststad Brug",
    "Voorbeeldgem Kerk",
  ]);
  await inside(fromList);
  await fromList.getByRole("option", { name: "Teststad Markt" }).click();
  await expect(from).toHaveValue("Teststad Markt");

  const to = field(page, "Naar (halte)");
  const toList = page.getByRole("listbox", { name: "Naar (halte)" });
  await to.focus();
  await page.keyboard.press("ArrowDown");
  await expect(toList.getByRole("group", { name: "Richting Voorbeeldgem Kerk" }).getByRole("option")).toHaveText(["Teststad Brug", "Voorbeeldgem Kerk"]);
  await expect(toList.getByRole("group", { name: "Richting Teststad Station" }).getByRole("option")).toHaveText(["Teststad Station"]);
  await inside(toList);
  // Nothing is filled in by the list: the field stays empty until a pick.
  await expect(to).toHaveValue("");

  // A detour: another stop, found by typing among the other stops.
  await to.fill("jubileum");
  await expect(toList.getByRole("group", { name: "Andere haltes" }).getByRole("option")).toHaveText([longStop]);
  await inside(toList);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await toList.getByRole("option", { name: longStop }).click();
  await expect(to).toHaveValue(longStop);
  await fill(page, "Gepland vertrek", "742");
  await page.getByRole("button", { name: "Rit opslaan" }).click();

  await expect(page).toHaveURL(/\/app\/rides$/);
  expect(api.state.rides).toMatchObject([{ line_id: lines.three.id, from_stop_id: stops.market.id, to_stop_id: detour.id, route_id: null }]);
  expect(errors).toEqual([]);
});

test("shows how many rides a day has, and the rides of a day that is picked", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, {
    ...network,
    rides: [rideOf(1), rideOf(2, { planned_departure: "17:05", planned_arrival: "17:20" }), rideOf(3, { service_date: "2026-12-18", line_id: lines.seventy.id, to_stop_id: stops.church.id })],
  });
  await page.goto("/app/rides");
  await expect(page.getByRole("listitem")).toHaveCount(3);
  // Side by side on a wide screen, the list and the calendar have the same
  // outline: as tall, and starting on one line.
  const cards = await page.evaluate(() => [...document.querySelectorAll("main .card")].map((card) => card.getBoundingClientRect().toJSON() as DOMRect));
  expect(cards).toHaveLength(2);
  if (cards[0]?.y === cards[1]?.y) expect(cards[0]?.height).toBe(cards[1]?.height);
  else expect(cards[1]?.x).toBe(cards[0]?.x);

  await page.getByRole("button", { name: "vrijdag 18 december 2026, 1 rit" }).click();

  await expect(page.getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "18 december 2026" })).toBeVisible();
  await expect(row(page, "Voorbeeldgem Kerk")).toBeVisible();
  await page.getByRole("button", { name: "Toon alle ritten" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(3);
  // A day after today cannot be picked.
  await expect(page.getByRole("button", { name: "dinsdag 22 december 2026" })).toBeDisabled();
  expect(errors).toEqual([]);
});

// A long list shows a part at a time: eight rides where the list and the
// calendar stand side by side, five on a phone, where the calendar comes
// under the list. Side by side the calendar shows the month before as well.
test("shows a long list a part at a time, and more where there is room", async ({ page }) => {
  const errors = errorsOf(page);
  const twelve = Array.from({ length: 12 }, (_, index) => rideOf(index + 1, { service_date: `2026-12-${String(21 - index).padStart(2, "0")}` }));
  await playApi(page, { ...network, rides: twelve });
  await page.goto("/app/rides");
  await expect(page.locator(".page-action").getByRole("link", { name: "Nieuwe rit" })).toBeVisible();
  const tops = await page.evaluate(() => [...document.querySelectorAll("main .card")].map((card) => card.getBoundingClientRect().y));
  const sideBySide = tops[0] === tops[1];
  const perPage = sideBySide ? 8 : 5;

  await expect(page.getByRole("listitem")).toHaveCount(perPage);
  const pages = page.getByRole("navigation", { name: "Bladeren door de ritten" });
  await expect(pages.getByRole("status")).toHaveText(`1 tot ${String(perPage)} van 12`);
  await expect(pages.getByRole("button", { name: "Vorige" })).toBeDisabled();
  await expect(page.getByText("november 2026")).toHaveCount(sideBySide ? 1 : 0);

  await pages.getByRole("button", { name: "Volgende" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(sideBySide ? 4 : 5);
  await expect(pages.getByRole("status")).toHaveText(sideBySide ? "9 tot 12 van 12" : "6 tot 10 van 12");
  await pages.getByRole("button", { name: "Vorige" }).click();
  await expect(pages.getByRole("status")).toHaveText(`1 tot ${String(perPage)} van 12`);
  expect(errors).toEqual([]);
});

test("shows the same screen after a reload, and follows back and forward", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, { ...network, rides: [rideOf(1)] });
  await page.goto("/app/rides");
  await expect(row(page, "07:42")).toBeVisible();
  await page.reload();
  await ridesShown(page);
  await expect(row(page, "07:42")).toBeVisible();

  await page.locator(".page-action").getByRole("link", { name: "Nieuwe rit" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nieuwe rit");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nieuwe rit");
  await expect(field(page, "Lijn")).toBeVisible();

  await page.goBack();
  await ridesShown(page);
  await page.goForward();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nieuwe rit");
  await page.getByRole("link", { name: "Terug" }).click();
  await ridesShown(page);
  await expect(page).toHaveURL(/\/app\/rides$/);
  expect(errors).toEqual([]);
});

// The router puts the keyboard on the content of the next screen. A screen
// that loads draws itself again once its rides are there: the keyboard stays
// on its content, and does not fall back to the start of the page.
test("keeps the keyboard on the content of a screen once it has loaded", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, { ...network, rides: [rideOf(1)] });
  await page.goto("/app/rides");
  await expect(row(page, "07:42")).toBeVisible();
  const held: (() => void)[] = [];
  api.hooks.wait = (request) => (request.url.startsWith("/v1/changes") ? new Promise<void>((resolve) => held.push(resolve)) : undefined);

  await page.locator(".page-action").getByRole("link", { name: "Nieuwe rit" }).click();
  await expect.poll(() => held.length).toBe(1);
  await expect(page.locator("main")).toBeFocused();
  for (const release of held) release();

  await expect(field(page, "Lijn")).toBeVisible();
  await expect(page.locator("main")).toBeFocused();
  expect(errors).toEqual([]);
});

// A ride kept in a form that was left before its answer came: the list is on
// show when the answer comes, and draws again. Every control of it is a new
// element then. The keyboard stays where it was, on the same control of the
// same ride or on the same day of the calendar, where the arrow keys go on.
for (const on of ["a ride", "the calendar"] as const) {
  test(`keeps the keyboard on ${on} when a ride comes in late`, async ({ page }) => {
    const errors = errorsOf(page);
    const api = await playApi(page, { ...network, rides: [rideOf(1)] });
    await page.goto("/app/rides");
    await expect(row(page, "07:42")).toBeVisible();
    await page.locator(".page-action").getByRole("link", { name: "Nieuwe rit" }).click();
    await fill(page, "Lijn", "3");
    await fill(page, "Van (halte)", "Teststad Station");
    await fill(page, "Naar (halte)", "Teststad Markt");
    await fill(page, "Gepland vertrek", "815");
    const held: (() => void)[] = [];
    api.hooks.wait = (request) => (request.method === "PUT" ? new Promise<void>((resolve) => held.push(resolve)) : undefined);
    await page.getByRole("button", { name: "Rit opslaan" }).click();
    await expect.poll(() => held.length).toBe(1);
    await page.goBack();
    await ridesShown(page);
    await expect(page.getByRole("listitem").filter({ hasText: "Teststad" })).toHaveCount(1);

    const day = page.getByRole("button", { name: /^maandag 21 december 2026/ });
    const wipe = row(page, "07:42").getByRole("button", { name: "Wis" });
    await (on === "a ride" ? wipe : day).focus();
    for (const release of held) release();
    await expect(page.getByRole("listitem").filter({ hasText: "Teststad" })).toHaveCount(2);

    if (on === "a ride") {
      // The ride that came in leaves later, so it stands first.
      await expect(row(page, "07:42").getByRole("button", { name: "Wis" })).toBeFocused();
    } else {
      await expect(day).toBeFocused();
      await expect(day).toHaveAccessibleName("maandag 21 december 2026, 2 ritten");
      await page.keyboard.press("ArrowLeft");
      await expect(page.getByRole("button", { name: /^zondag 20 december 2026/ })).toBeFocused();
    }
    expect(errors).toEqual([]);
  });
}

// A reload while a font is still on its way breaks that download off, and
// Firefox writes it to the console. A visitor who reloads loses nothing by
// it, so a test reloads a page that has its letters.
const lettersLoaded = (page: Page) => page.evaluate(() => document.fonts.ready.then(() => undefined));

// Step 3.5a: every screen of the rides at its own address, also the form of
// a ride that is changed, whose ride is in the query.
test("shows the same ride after a reload of its form, and follows back and forward", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, { ...network, rides: [rideOf(1)] });
  const address = `/app/rides/edit?id=${rideOf(1).id}`;
  await page.goto("/app/rides");
  await row(page, "Teststad Station →naar Teststad Markt").getByRole("link", { name: "Bewerk" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rit bewerken");
  expect(`${new URL(page.url()).pathname}${new URL(page.url()).search}`).toBe(address);

  await lettersLoaded(page);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rit bewerken");
  await expect(field(page, "Van (halte)")).toHaveValue("Teststad Station");
  expect(`${new URL(page.url()).pathname}${new URL(page.url()).search}`).toBe(address);

  // Back and forward stay in the page: the router shows the screen.
  await page.goBack();
  await ridesShown(page);
  await expect(page).toHaveURL(/\/app\/rides$/);
  await page.goForward();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rit bewerken");
  await expect(field(page, "Van (halte)")).toHaveValue("Teststad Station");
  await page.getByRole("link", { name: "Annuleren" }).click();
  await ridesShown(page);
  await expect(page).toHaveURL(/\/app\/rides$/);
  expect(errors).toEqual([]);
});

// Opened straight at its address, as from a bookmark: each screen shows
// itself, and again after a reload.
for (const [address, title] of [
  ["/app/rides", "Ritten"],
  ["/app/rides/new", "Nieuwe rit"],
  [`/app/rides/new?return=${rideOf(1).id}`, "Nieuwe rit"],
  [`/app/rides/edit?id=${rideOf(1).id}`, "Rit bewerken"],
] as const) {
  test(`shows the same screen after a reload at ${address}`, async ({ page }) => {
    const errors = errorsOf(page);
    await playApi(page, { ...network, rides: [rideOf(1)] });
    await page.goto(address);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);

    await lettersLoaded(page);
    await page.reload();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(page).toHaveTitle(/^Turfer · /);
    expect(`${new URL(page.url()).pathname}${new URL(page.url()).search}`).toBe(address);
    expect(errors).toEqual([]);
  });
}

test("goes on to the rides from /app once signed in, and back leaves the app", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, { ...network, rides: [rideOf(1)] });
  await page.goto("/");
  // The page loads its app after the load event, and first the polyfill of
  // Temporal where the browser lacks it: leaving before it is drawn breaks
  // that off, which WebKit writes to the console. A visitor arrives first.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Turfer");
  await page.goto("/app");

  await ridesShown(page);
  await expect(page).toHaveURL(/\/app\/rides$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  expect(errors).toEqual([]);
});

test("says that it does not know whether a ride is kept when the server does not answer, and keeps what was filled in", async ({ page }) => {
  // The browser writes the failed request to the console itself.
  const errors = errorsOf(page, [/Failed to load resource/i, /\/v1\/rides\//]);
  const api = await playApi(page, network);
  await page.goto("/app/rides/new");
  await fill(page, "Lijn", "3");
  await fill(page, "Van (halte)", "Teststad Station");
  await fill(page, "Naar (halte)", "Teststad Markt");
  await fill(page, "Gepland vertrek", "742");
  await fill(page, "Notitie (optioneel)", "Druk");
  api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
  await page.getByRole("button", { name: "Rit opslaan" }).click();

  // Not sure is a warning, in orange, said politely, as everywhere (L8 of
  // the UI review of 3.9a): it was a red alert.
  const unsure = page.getByRole("status").filter({ hasText: "Het is niet zeker of de rit bewaard is" });
  await expect(unsure).toBeVisible();
  await expect(unsure).toHaveClass("form__error form__error--warning");
  await expect(page).toHaveURL(/\/app\/rides\/new$/);
  await expect(field(page, "Lijn")).toHaveValue("3");
  await expect(field(page, "Van (halte)")).toHaveValue("Teststad Station");
  await expect(field(page, "Gepland vertrek")).toHaveValue("07:42");
  await expect(field(page, "Notitie (optioneel)")).toHaveValue("Druk");
  expect(api.state.rides).toEqual([]);

  // The server is back: the same form, sent again, is kept once.
  delete api.hooks.before;
  await page.getByRole("button", { name: "Rit opslaan" }).click();
  await expect(page).toHaveURL(/\/app\/rides$/);
  await expect(row(page, "07:42")).toContainText("Druk");
  expect(api.state.rides).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("explains a day before 1 December 2026 in a window, and sends no ride", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, network);
  await page.goto("/app/rides/new");
  await fill(page, "Datum", "30/11/2026");
  await fill(page, "Lijn", "3");
  await fill(page, "Van (halte)", "Teststad Station");
  await fill(page, "Naar (halte)", "Teststad Markt");
  await page.getByRole("button", { name: "Rit opslaan" }).click();

  const window = page.getByRole("dialog");
  await expect(window.getByRole("heading", { name: "Te vroeg" })).toBeVisible();
  await expect(window).toContainText("Turfer telt ritten vanaf 1 december 2026.");
  expect(api.writes()).toEqual([]);
  await window.getByRole("button", { name: "Begrepen" }).click();
  await expect(window).toBeHidden();
  await expect(field(page, "Van (halte)")).toHaveValue("Teststad Station");
  expect(errors).toEqual([]);
});

const refusals: [string, Partial<PlayedOptions>, string, string][] = [
  ["a day after today", {}, "Nog niet gereden", "22/12/2026"],
  ["a departure time that another ride of the day has", { rides: [rideOf(1)] }, "Dit vertrekuur heb je al", "21/12/2026"],
  ["a day that is full", { rides: [rideOf(1, { planned_departure: "06:00" })], settings: { rides_per_day: 1 } }, "Deze dag is vol", "21/12/2026"],
];
for (const [name, seed, title, day] of refusals) {
  test(`explains ${name} in a window, and keeps the form as it is`, async ({ page }) => {
    // A browser writes an answer with 409 to the console itself.
    const errors = errorsOf(page, [/the server responded with a status of 409/]);
    const api = await playApi(page, { ...network, ...seed });
    const before = api.state.rides.length;
    await page.goto("/app/rides/new");
    await fill(page, "Datum", day);
    await fill(page, "Lijn", "3");
    await fill(page, "Van (halte)", "Teststad Station");
    await fill(page, "Naar (halte)", "Teststad Markt");
    await fill(page, "Gepland vertrek", "742");
    await page.getByRole("button", { name: "Rit opslaan" }).click();

    const window = page.getByRole("dialog");
    await expect(window.getByRole("heading", { name: title })).toBeVisible();
    await window.getByRole("button", { name: "Begrepen" }).click();
    await expect(page).toHaveURL(/\/app\/rides\/new$/);
    await expect(field(page, "Gepland vertrek")).toHaveValue("07:42");
    expect(api.state.rides).toHaveLength(before);
    expect(errors).toEqual([]);
  });
}

test("picks a line quickly, a product and a colour", async ({ page }) => {
  const errors = errorsOf(page);
  const pass = { id: rideOf(40).id, kind: "own" as const, name: "Winterpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2027-02-28", minimum_rides: 10, version: 30, deleted: false };
  const api = await playApi(page, { ...network, wallet: [pass] });
  await page.goto("/app/rides/new");
  // The label is what a finger meets: it is larger than the badge in it.
  await page.getByRole("group", { name: "Lijn snel kiezen" }).locator("label").filter({ hasText: "Lijn 70a" }).click();
  await expect(field(page, "Lijn")).toHaveValue("70a");
  // The colours are folded away until someone asks for them.
  await page.locator("summary").filter({ hasText: "Kleur van de lijn" }).click();
  await page.getByRole("group", { name: "Kleur van de lijn" }).locator("label").filter({ hasText: "Donkerblauw" }).click();
  await fill(page, "Van (halte)", "Teststad Station");
  await fill(page, "Naar (halte)", "Voorbeeldgem Kerk");
  await page.getByRole("button", { name: "Product Los ticket" }).click();
  await page.getByText("Winterpas", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Product Winterpas" })).toBeVisible();
  await page.getByRole("button", { name: "Rit opslaan" }).click();

  await expect(page).toHaveURL(/\/app\/rides$/);
  await expect(row(page, "Voorbeeldgem Kerk")).toContainText("Winterpas");
  expect(api.state.rides[0]).toMatchObject({ line_id: lines.seventy.id, wallet_item_id: pass.id });
  expect(api.state.lineColors).toMatchObject([{ line_id: lines.seventy.id, color: "#0056A4" }]);
  expect(errors).toEqual([]);
});

// Every screen of the rides fits every device, upright and sideways: nothing
// sticks out to the side, the title leaves room, and the footnote about De
// Lijn is there at the end of the page. With a stop name as long as they get.
const many = [
  rideOf(1),
  rideOf(2, { planned_departure: "17:05", planned_arrival: "17:31", departure_delay_min: 3, arrival_delay_min: 5, note: "Druk op de terugweg", vehicle_number: "5512", detour: true }),
  rideOf(3, { service_date: "2026-12-18", line_id: lines.seventy.id, from_stop_id: rideOf(27).id, to_stop_id: stops.church.id }),
  // Enough rides for a list that is longer than the calendar next to it.
  ...["2026-12-17", "2026-12-16", "2026-12-15", "2026-12-14", "2026-12-11"].map((service_date, index) =>
    rideOf(4 + index, { service_date, from_stop_id: stops.market.id, to_stop_id: stops.station.id, distance_m: null, planned_arrival: null }),
  ),
];
const longNetwork = { ...network, stops: [...network.stops, { id: rideOf(27).id, name: longStop, municipality: null, version: 27, deleted: false }] };

for (const [name, address, ready] of [
  ["the rides", "/app/rides", "Nieuwe rit"],
  ["the form of a ride", `/app/rides/edit?id=${rideOf(3).id}`, "Wijziging opslaan"],
] as const) {
  test(`fits the screen, upright and sideways: ${name}`, async ({ page }) => {
    const errors = errorsOf(page);
    await playApi(page, { ...longNetwork, rides: many });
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
        menuRight: box("header .menu__opener").right,
        left: Math.min(...controls.map((rect) => rect.left)),
        right: Math.max(...controls.map((rect) => rect.right)),
      };
    });

    // Nothing sticks out to the side, so nobody scrolls sideways.
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
    expect(layout.menuRight).toBeLessThanOrEqual(layout.width);
    expect(layout.left).toBeGreaterThanOrEqual(0);
    expect(layout.right).toBeLessThanOrEqual(layout.width);
    // Sideways, the title must not eat the screen: at most a third of it.
    expect(layout.title).toBeLessThanOrEqual(layout.height / 3);
    // The header shows at the top, and the footnote at the end of the page.
    await expect(page.getByRole("banner")).toBeInViewport();
    // Scrolling stops on a whole pixel and the page may end on half a one, so
    // the end of the footnote is measured with a pixel to spare.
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

// For the eye: the two screens in each theme, kept with the test results.
// The picture is the last step, after the check that the page gave no error:
// to take it, WebKit adds a style to the page, which the policy refuses.
for (const theme of ["light", "dark", "oled"] as const) {
  for (const [name, address, ready] of [
    ["rides", "/app/rides", "Nieuwe rit"],
    ["ride-form", "/app/rides/new", "Rit opslaan"],
  ] as const) {
    test(`shows ${name} in the ${theme} theme`, async ({ page }, testInfo) => {
      const errors = errorsOf(page);
      await playApi(page, {
        ...longNetwork,
        rides: many,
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

      const picture = testInfo.outputPath(`${name}-${theme}.png`);
      await page.screenshot({ path: picture, fullPage: true, caret: "initial" });
      await testInfo.attach(`${name}-${theme}`, { path: picture, contentType: "image/png" });
    });
  }
}

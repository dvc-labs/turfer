// @vitest-environment happy-dom
// The stops at /app/stops: find a stop by part of its name, and see which
// lines stop there by the Turfer's own routes and rides. Only to read:
// routes and stops are changed and wiped under the routes. The server is the
// played API; e2e/stops.spec.ts drives the same screen in real browsers.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rideValues } from "../../apps/web/src/ride-text.ts";
import { showStop, showStops } from "../../apps/web/src/stops.ts";
import { appAround, fieldOf, lineOf, lines, named, network, rideOf, routeOf, still, stopOf, stops, t, today, type } from "./app-fixture.ts";
import { type PlayedOptions, playedApi, playedId } from "./played-api.ts";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

const bridge = stopOf(4, "Teststad Brug");
const park = stopOf(5, "Teststad Park");
// Line 3 has a route; line 70a only rides.
const route = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, bridge.id]);
const ride = rideOf(1, { line_id: lines.seventy.id, from_stop_id: stops.station.id, to_stop_id: stops.church.id });

async function open(options: Partial<PlayedOptions> = {}, onShow: () => boolean = still) {
  const api = playedApi({ today, ...network, stops: [...network.stops, bridge, park], routes: [route], rides: [ride], ...options });
  const { app, went } = appAround(api);
  await showStops(app, onShow);
  return { api, app, went };
}

const search = (typed: string) => type(fieldOf("Halte zoeken"), typed);
const said = () => document.querySelector("main [role=status]")?.textContent;
const rows = () => [...document.querySelectorAll<HTMLElement>("main .list-row")];
// Each stop found, with the lines that stop there as their badges say them.
const found = () =>
  rows().map((row) => [
    row.querySelector(".list-row__title")?.textContent,
    [...row.querySelectorAll(".list-row__meta .line-badge [aria-hidden=true]")].map((badge) => badge.textContent),
  ]);

describe("the stops, signed out", () => {
  it("asks to sign in, and shows no stop", async () => {
    await open({ signedIn: false });

    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(rows()).toEqual([]);
  });

  it("asks to sign in when the session is gone by the time the stops load", async () => {
    const api = playedApi({ today, ...network });
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? { status: 401, body: { code: "unauthenticated" } } : undefined);
    await showStops(appAround(api).app, still);

    await vi.waitFor(() => expect(named("Aanmelden met Google")).toBeTruthy());
  });

  // An answer that comes after the visitor went on draws nothing: no
  // stops, no words that they cannot load, and no sign-in.
  it.each([
    ["the stops", undefined],
    ["that they cannot load", { status: 500, body: { code: "internal_error" } }],
    ["sign-in", { status: 401, body: { code: "unauthenticated" } }],
  ] as const)("draws nothing for someone who went elsewhere while they loaded: not %s", async (_what, answer) => {
    const api = playedApi({ today, ...network });
    let release: (() => void) | undefined;
    api.hooks.wait = (request) => (request.url.startsWith("/v1/changes") ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    if (answer) api.hooks.after = (request) => (request.url.startsWith("/v1/changes") ? answer : undefined);
    let onShow = true;
    const shown = showStops(appAround(api).app, () => onShow);
    await vi.waitFor(() => expect(release).toBeDefined());
    onShow = false;
    document.body.replaceChildren();
    release?.();
    await shown;

    expect(document.body.textContent).toBe("");
  });

  it("says the stops cannot load, when the server cannot be reached", async () => {
    const api = playedApi({ today, ...network });
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    await showStops(appAround(api).app, still);

    expect(document.querySelector("main")?.textContent).toContain(t("stops.unreachable"));
  });
});

describe("the stops", () => {
  it("has its title, a way back to the rides and no main action", async () => {
    await open();

    expect(document.title).toBe("Turfer · haltes");
    expect(document.querySelector("h1")?.textContent).toBe("Haltes");
    expect(document.querySelector(".label")?.textContent).toBe("Ritten");
    expect(named("Terug").getAttribute("href")).toBe("/app/rides");
    expect(document.querySelectorAll(".button--primary")).toHaveLength(0);
  });

  it("says how many stops it knows, and asks for part of a name before it lists any", async () => {
    await open();

    expect(said()).toBe("5 haltes bekend. Typ een deel van een naam.");
    expect(rows()).toEqual([]);
  });

  it("finds stops by part of their name, the name that starts with it first", async () => {
    await open();
    search("teststad");
    expect(found().map(([name]) => name)).toEqual(["Teststad Brug", "Teststad Markt", "Teststad Park", "Teststad Station"]);
    expect(said()).toBe("4 haltes gevonden.");

    search("STATION");
    expect(found().map(([name]) => name)).toEqual(["Teststad Station"]);
    expect(said()).toBe("1 halte gevonden.");
  });

  it("shows the lines that stop at each stop, by its routes and its rides, by number and in their colour", async () => {
    // The book has 70a first, as the older version: the lines stand by their
    // number all the same.
    await open({ lines: [lines.seventy, { ...lines.three, version: 5 }], lineColors: [{ line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false }] });
    search("e");

    expect(found()).toEqual([
      ["Teststad Brug", ["3"]],
      ["Teststad Markt", ["3"]],
      ["Teststad Park", []],
      ["Teststad Station", ["3", "70a"]],
      ["Voorbeeldgem Kerk", ["70a"]],
    ]);
    expect(rows()[0]?.querySelector<HTMLElement>(".line-badge")?.style.getPropertyValue("--line-colour")).toBe("#0056A4");
    // A screen reader hears the line by its name.
    expect(rows()[3]?.querySelector(".list-row__meta")?.textContent).toBe("3Lijn 370aLijn 70a");
  });

  // By number, not by text: line 3 before line 12.
  it("puts line 3 before line 12", async () => {
    const twelve = lineOf(5, "12");
    await open({ lines: [...network.lines, twelve], rides: [ride, rideOf(2, { line_id: twelve.id })] });
    search("teststad station");

    expect(found()).toEqual([["Teststad Station", ["3", "12", "70a"]]]);
  });

  it("says that no line is known for a stop no route or ride uses", async () => {
    await open();
    search("park");

    expect(rows()[0]?.querySelector(".list-row__meta")?.textContent).toBe("Geen lijn bekend");
  });

  it("shows the municipality of a stop that has one, before its lines", async () => {
    const square = { ...stopOf(6, "Markt", "Voorbeeldgem") };
    await open({ stops: [...network.stops, square], rides: [rideOf(2, { from_stop_id: square.id, to_stop_id: stops.station.id })] });
    search("voorbeeldgem");

    expect(found()).toEqual([
      ["Voorbeeldgem Kerk", []],
      ["Markt", ["3"]],
    ]);
    expect(rows()[1]?.querySelector(".list-row__meta")?.textContent).toBe("Voorbeeldgem3Lijn 3");
  });

  it("leaves out the lines of wiped routes and rides", async () => {
    await open({ routes: [{ ...route, deleted: true }], rides: [{ ...ride, deleted: true }] });
    search("teststad station");

    expect(found()).toEqual([["Teststad Station", []]]);
  });

  it("shows at most thirty stops, and says how many it found", async () => {
    const many = Array.from({ length: 35 }, (_, at) => stopOf(30 + at, `Teststad Halte ${String(at + 1).padStart(2, "0")}`));
    await open({ stops: many, routes: [], rides: [] });
    search("halte");

    expect(rows()).toHaveLength(30);
    expect(found()[29]?.[0]).toBe("Teststad Halte 30");
    expect(said()).toBe("35 haltes gevonden. De eerste 30 staan hieronder: typ meer letters voor de andere.");
  });

  it("says when no stop holds what is typed", async () => {
    await open();
    search("Zwijnaarde");

    expect(rows()).toEqual([]);
    expect(said()).toBe("Geen halte gevonden met “Zwijnaarde”.");
  });

  it("says that there are no stops yet, and where they come from", async () => {
    await open({ stops: [], routes: [], rides: [] });

    expect(said()).toBe(t("stops.none"));
    search("markt");
    expect(said()).toBe(t("stops.none"));
  });

  // Only to read: a route is changed under the routes, and so is a stop.
  // Each stop links to its own screen, and that is all there is to press.
  it("offers nothing to change, and links each stop to its own screen", async () => {
    await open();
    search("teststad");

    expect(rows().flatMap((row) => [...row.querySelectorAll("button")])).toEqual([]);
    expect(rows().map((row) => [...row.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")]))).toEqual([
      [["Teststad Brug", `/app/stops/stop?id=${bridge.id}`]],
      [["Teststad Markt", `/app/stops/stop?id=${stops.market.id}`]],
      [["Teststad Park", `/app/stops/stop?id=${park.id}`]],
      [["Teststad Station", `/app/stops/stop?id=${stops.station.id}`]],
    ]);
  });

  // A write of another screen may end while this one is on show: the list
  // follows the book, for as long as the screen is on show.
  it("follows a stop that comes in while it is on show, and stops once it is left", async () => {
    let shown = true;
    const { app } = await open({}, () => shown);
    search("nieuw");
    expect(rows()).toEqual([]);

    await app.client.putStop(playedId(950), { name: "Teststad Nieuw", municipality: null, base_version: 0 });
    await vi.waitFor(() => expect(found()).toEqual([["Teststad Nieuw", []]]));

    shown = false;
    await app.client.putStop(playedId(951), { name: "Teststad Nieuwer", municipality: null, base_version: 0 });
    await new Promise((settle) => setTimeout(settle, 20));
    expect(found()).toEqual([["Teststad Nieuw", []]]);
  });
});

// The screen of one stop at /app/stops/stop?id=: the lines that stop there
// with their directions by the Turfer's own routes, the rides from and to
// it, and a new ride from here as its one main action. Only to read.
describe("the screen of a stop", () => {
  const mill = stopOf(7, "Teststad Molenstraat");
  // Line 3 runs each way; the way back passes the mill. Line 70a has only
  // rides at the station.
  const there = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, bridge.id, stops.church.id]);
  const back = routeOf(2, lines.three.id, [stops.church.id, mill.id, stops.market.id, stops.station.id]);
  const rides = [
    rideOf(1, { service_date: "2026-12-18", line_id: lines.seventy.id, from_stop_id: stops.station.id, to_stop_id: stops.church.id }),
    rideOf(2, { service_date: "2026-12-21", from_stop_id: stops.market.id, to_stop_id: stops.station.id }),
    rideOf(3, { service_date: "2026-12-20", from_stop_id: stops.church.id, to_stop_id: stops.station.id }),
  ];

  async function openStop(id: string, options: Partial<PlayedOptions> = {}, onShow: () => boolean = still) {
    const api = playedApi({ today, ...network, stops: [...network.stops, bridge, park, mill], routes: [back, there], rides, ...options });
    const { app, went } = appAround(api, { search: `?id=${id}` });
    await showStop(app, onShow);
    return { api, app, went };
  }
  const card = (title: string) => [...document.querySelectorAll<HTMLElement>("main .card")].find((each) => each.querySelector("h2")?.textContent === title);
  const rowsOf = (title: string) =>
    [...(card(title)?.querySelectorAll<HTMLElement>(".list-row") ?? [])].map((row) => [
      row.querySelector(".list-row__title")?.textContent,
      row.querySelector(".list-row__meta")?.textContent,
    ]);

  it("has the stop as its title, a way back to the stops, and a new ride from here as its main action", async () => {
    await openStop(stops.station.id);

    expect(document.title).toBe("Turfer · halte");
    expect(document.querySelector("h1")?.textContent).toBe("Teststad Station");
    expect(document.querySelector(".label")?.textContent).toBe("Haltes");
    expect(named("Terug").getAttribute("href")).toBe("/app/stops");
    const main = [...document.querySelectorAll(".button--primary")];
    expect(main.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["Nieuwe rit vanaf hier", `/app/rides/new?from=${stops.station.id}`]]);
  });

  it("shows each line that stops there, by number, with each direction of its routes and the next stop", async () => {
    await openStop(stops.market.id);

    expect(rowsOf("Lijnen")).toEqual([
      ["3Lijn 3 Richting Voorbeeldgem Kerk", "Volgende halte: Teststad Brug"],
      ["3Lijn 3 Richting Teststad Station", "Volgende halte: Teststad Station"],
    ]);
  });

  // The book has 70a first, as the older version: the lines stand by their
  // number all the same.
  it("says when a line has only rides at the stop, and no route with it", async () => {
    await openStop(stops.station.id, { lines: [lines.seventy, { ...lines.three, version: 5 }] });

    expect(rowsOf("Lijnen")).toEqual([
      ["3Lijn 3 Richting Voorbeeldgem Kerk", "Volgende halte: Teststad Markt"],
      ["70aLijn 70a", "Uit je ritten: geen route met deze halte"],
    ]);
  });

  it("says that no direction is known for a line whose only route is the stop alone", async () => {
    await openStop(park.id, { routes: [routeOf(5, lines.seventy.id, [park.id])] });

    expect(rowsOf("Lijnen")).toEqual([["70aLijn 70a", "Geen richting bekend uit je routes"]]);
  });

  it("shows the rides from and to the stop, the newest first, at most five, and how many there are", async () => {
    const more = Array.from({ length: 5 }, (_, at) => rideOf(10 + at, { service_date: `2026-12-0${at + 2}`, planned_departure: "08:00", from_stop_id: stops.station.id }));
    await openStop(stops.station.id, { rides: [...rides, ...more] });

    expect(card("Je ritten hier")?.querySelector(".section-header__count")?.textContent).toBe("8 ritten");
    expect(rowsOf("Je ritten hier").map(([title]) => title)).toEqual([
      "3Lijn 3 Teststad Markt →naar Teststad Station",
      "3Lijn 3 Voorbeeldgem Kerk →naar Teststad Station",
      "70aLijn 70a Teststad Station →naar Voorbeeldgem Kerk",
      "3Lijn 3 Teststad Station →naar Teststad Markt",
      "3Lijn 3 Teststad Station →naar Teststad Markt",
    ]);
    expect(card("Je ritten hier")?.textContent).toContain("De laatste 5 staan hier; alle ritten staan bij Ritten.");
    // Only to read: no return, change or wipe here.
    expect(card("Je ritten hier")?.querySelectorAll("a, button")).toHaveLength(0);
  });

  // A ride shows here as the list of rides shows it: its product too.
  it("shows a ride as the list of rides does, with its product", async () => {
    const pass = { id: playedId(40), kind: "own" as const, name: "Winterpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2027-02-28", minimum_rides: 10, version: 30, deleted: false };
    await openStop(stops.station.id, { rides: [rideOf(1, { wallet_item_id: pass.id })], wallet: [pass] });

    expect(rowsOf("Je ritten hier")).toEqual([["3Lijn 3 Teststad Station →naar Teststad Markt", "07:42 tot 07:51 · 9 min · 2,1 km · Winterpas"]]);
  });

  it("says when no line is known and no ride passes the stop", async () => {
    await openStop(park.id);

    expect(card("Lijnen")?.textContent).toContain("Nog geen lijn bekend aan deze halte.");
    expect(card("Je ritten hier")?.textContent).toContain("Nog geen ritten van of naar deze halte.");
  });

  it("shows that it is not found for a stop that does not exist, or that is wiped", async () => {
    await openStop(playedId(990));
    expect(document.querySelector("h1")?.textContent).toBe(t("notFound.heading"));
    // As on every screen: the way to the rides and sign-out (CodeRabbit on #108).
    expect(document.querySelector("header .account-link")?.textContent).toBe("Mijn ritten");
    expect([...document.querySelectorAll("header .menu__panel button")].map((button) => button.textContent)).toEqual(["Afmelden"]);

    document.body.replaceChildren();
    await openStop(park.id, { stops: [...network.stops, { ...park, deleted: true }] });
    expect(document.querySelector("h1")?.textContent).toBe(t("notFound.heading"));
  });

  it("follows a ride that comes in while it is on show, and stops once it is left", async () => {
    let shown = true;
    const { app } = await openStop(park.id, {}, () => shown);
    const write = (n: number) => app.client.putRide(rideOf(n).id, { ...rideValues(rideOf(n, { from_stop_id: park.id, to_stop_id: stops.station.id, planned_departure: `09:${String(n)}`, planned_arrival: null })), base_version: 0 });
    await write(20);
    await vi.waitFor(() => expect(rowsOf("Je ritten hier")).toHaveLength(1));

    shown = false;
    await write(21);
    await new Promise((settle) => setTimeout(settle, 20));
    expect(rowsOf("Je ritten hier")).toHaveLength(1);
  });

  it("draws nothing for someone who went elsewhere while it loaded", async () => {
    const api = playedApi({ today, ...network });
    let release: (() => void) | undefined;
    api.hooks.wait = (request) => (request.url.startsWith("/v1/changes") ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    let onShow = true;
    const shown = showStop(appAround(api, { search: `?id=${stops.station.id}` }).app, () => onShow);
    await vi.waitFor(() => expect(release).toBeDefined());
    onShow = false;
    document.body.replaceChildren();
    release?.();
    await shown;

    expect(document.body.textContent).toBe("");
  });
});

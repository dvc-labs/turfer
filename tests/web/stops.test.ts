// @vitest-environment happy-dom
// The stops at /app/stops: find a stop by part of its name, and see which
// lines stop there by the Turfer's own routes and rides. Only to read:
// routes and stops are changed and wiped under the routes. The server is the
// played API; e2e/stops.spec.ts drives the same screen in real browsers.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { showStops } from "../../apps/web/src/stops.ts";
import { appAround, fieldOf, lines, named, network, rideOf, routeOf, still, stopOf, stops, t, today, type } from "./app-fixture.ts";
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
  it("offers nothing to change", async () => {
    await open();
    search("teststad");

    expect(rows().flatMap((row) => [...row.querySelectorAll("a, button")])).toEqual([]);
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

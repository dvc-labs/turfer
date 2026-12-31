// @vitest-environment happy-dom
// The list of routes at /app/routes: each route with its line, its first and
// last stop, and what it knows and misses; a route is wiped at once and can
// come back. The server is the played API; e2e/routes.spec.ts drives the
// same screen in real browsers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showRoutes } from "../../apps/web/src/routes.ts";
import { appAround, lineOf, lines, named, network, rideOf, routeOf, segmentOf, still, stopOf, stops, t, texts, toast, today } from "./app-fixture.ts";
import { type PlayedOptions, playedApi, playedId } from "./played-api.ts";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

afterEach(() => vi.restoreAllMocks());

const routes = [
  routeOf(1, lines.seventy.id, [stops.church.id, stops.station.id]),
  routeOf(2, lines.three.id, [stops.station.id, stops.market.id, stops.church.id]),
];
const segments = [segmentOf(stops.station.id, stops.market.id, 800, 120), segmentOf(stops.market.id, stops.church.id, 1200, 0)];

async function open(options: Partial<PlayedOptions> = {}, still_: () => boolean = still) {
  const api = playedApi({ today, ...network, routes: structuredClone(routes), segments: structuredClone(segments), ...options });
  const { app, went } = appAround(api);
  await showRoutes(app, still_);
  return { api, app, went };
}

// The rows of the list of routes, not those of the lines and stops under it.
const inRoutes = (selector: string) => `[aria-label="Routes"] ${selector}`;
const rows = () => [...document.querySelectorAll<HTMLElement>(inRoutes(".list-row"))];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the routes, signed out", () => {
  it("asks to sign in, and shows no route", async () => {
    await open({ signedIn: false });

    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(rows()).toEqual([]);
  });
});

describe("the list of routes", () => {
  it("shows each route by its line, with its first and last stop and what it knows", async () => {
    await open({ lineColors: [{ line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false }] });

    expect(document.title).toBe("Turfer · routes");
    expect(document.querySelector("h1")?.textContent).toBe("Routes");
    expect(document.querySelector(".label")?.textContent).toBe("Ritten");
    // By the number of their line, as the line badges stand everywhere.
    expect(texts(inRoutes(".list-row__title"))).toEqual(["3Lijn 3 Teststad Station →naar Voorbeeldgem Kerk", "70aLijn 70a Voorbeeldgem Kerk →naar Teststad Station"]);
    // A total only when every segment knows it: never a sum of a part.
    expect(texts(inRoutes(".list-row__meta"))).toEqual(["3 haltes · 2 km · 2 min", "2 haltes · nog 1 stukje zonder afstand · nog 1 stukje zonder rittijd"]);
    expect(document.querySelector(".section-header__count")?.textContent).toBe("2 routes");
    expect(rows()[0]?.querySelector<HTMLElement>(".line-badge")?.style.getPropertyValue("--line-colour")).toBe("#0056A4");
    // A screen reader hears which route each action is for; the words on
    // show come first (L7 of the UI review of 3.9a).
    expect([...(rows()[0]?.querySelectorAll(".list-row__actions > *") ?? [])].map((action) => [action.textContent, action.getAttribute("aria-label")])).toEqual([
      ["Bewerk", "Bewerk de route van lijn 3, Teststad Station naar Voorbeeldgem Kerk"],
      ["Wis", "Wis de route van lijn 3, Teststad Station naar Voorbeeldgem Kerk"],
    ]);
  });

  it("says less than a minute for a route whose segments take nought minutes", async () => {
    await open({ routes: [routeOf(3, lines.three.id, [stops.market.id, stops.church.id])] });

    expect(texts(inRoutes(".list-row__meta"))).toEqual(["2 haltes · 1,2 km · minder dan een minuut"]);
  });

  it("has one main action, a link to a new route, and goes back to the rides", async () => {
    await open();
    const primary = [...document.querySelectorAll<HTMLAnchorElement>(".button--primary")];

    expect(primary.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["Nieuwe route", "/app/routes/new"]]);
    expect(named("Terug").getAttribute("href")).toBe("/app/rides");
  });

  it("gives each route its form and a way to wipe it", async () => {
    await open();

    const actions = [...(rows()[0]?.querySelectorAll(".list-row__actions > *") ?? [])];
    expect(actions.map((action) => [action.textContent, action.getAttribute("href")])).toEqual([
      ["Bewerk", `/app/routes/edit?id=${playedId(302)}`],
      ["Wis", null],
    ]);
  });

  it("says what a route is, when there is none yet", async () => {
    await open({ routes: [] });

    expect(document.querySelector(".empty-state")?.textContent).toContain("Nog geen routes");
    // A part of the card of the routes: a heading one level below its own.
    expect(document.querySelector(".card .empty-state h3")?.textContent).toBe("Nog geen routes");
    expect(rows()).toEqual([]);
  });

  it("says so in the page when the routes cannot be loaded", async () => {
    const api = playedApi({ today, ...network });
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    const { app } = appAround(api);
    await showRoutes(app, still);

    expect(document.querySelector("main")?.textContent).toContain("Je routes konden niet geladen worden.");
    expect(document.querySelector(".button--primary")).toBeNull();
  });
});

describe("wiping a route", () => {
  // H1 of the UI review of 3.9a, as in the list of rides: the keyboard goes
  // to the undo, and back to the list, never to the page.
  it("puts the keyboard on the undo, and on Wis of the route that takes its place once the message is closed", async () => {
    await open({ lines: [...network.lines, lineOf(9, "9")], routes: [...structuredClone(routes), routeOf(3, lineOf(9, "9").id, [stops.market.id, stops.church.id])] });
    const wipe = named("Wis", rows()[0]);
    wipe.focus();
    wipe.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));

    await vi.waitFor(() => expect(document.activeElement).toBe(named("Ongedaan maken", toast() ?? document)));
    toast()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    expect(rows()).toHaveLength(2);
    expect(document.activeElement).toBe(named("Wis", rows()[0]));
  });

  it("puts the keyboard on Wis of a line without a route that takes the place of the one wiped", async () => {
    await open({ lines: [...network.lines, lineOf(8, "8"), lineOf(9, "9")] });
    const lineRows = () => [...document.querySelectorAll<HTMLElement>('[aria-label="Lijnen zonder route"] .list-row')];
    const wipe = named("Wis", lineRows()[0]);
    wipe.focus();
    wipe.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));

    await vi.waitFor(() => expect(document.activeElement).toBe(named("Ongedaan maken", toast() ?? document)));
    toast()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    expect(lineRows()).toHaveLength(1);
    expect(document.activeElement).toBe(named("Wis", lineRows()[0]));
  });

  it("wipes at once on the version it saw, and brings the same route back", async () => {
    const { api } = await open();

    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Route gewist"));
    expect(texts(inRoutes(".list-row__title"))).toEqual(["70aLijn 70a Voorbeeldgem Kerk →naar Teststad Station"]);
    expect(api.writes().at(-1)).toBe(`DELETE /v1/routes/${playedId(302)}?base_version=302`);

    named("Ongedaan maken").click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Route teruggezet"));
    const back = api.calls.at(-1);
    expect(back?.url).toBe(`/v1/routes/${playedId(302)}`);
    expect(back?.body).toEqual({ line_id: lines.three.id, stop_ids: routes[1]?.stop_ids, base_version: api.state.routes.find((route) => route.id === playedId(302))!.version - 1 });
    expect(rows()).toHaveLength(2);
    expect(api.state.routes).toHaveLength(2);
  });

  it("says that another device changed the route, once the routes are loaded again", async () => {
    const { api } = await open();
    const stored = api.state.routes.find((route) => route.id === playedId(302))!;
    Object.assign(stored, { stop_ids: [stops.station.id, stops.church.id], version: 950 });

    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("intussen op een ander toestel gewijzigd. Je routes zijn opnieuw geladen."));
    expect(texts(inRoutes(".list-row__meta"))[0]).toBe("2 haltes · nog 1 stukje zonder afstand · nog 1 stukje zonder rittijd");
    // The next wipe goes on the version the list now shows.
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(api.writes().at(-1)).toBe(`DELETE /v1/routes/${playedId(302)}?base_version=950`));
  });

  it("says that the route could not come back when the account is full", async () => {
    const { api } = await open({ settings: { own_routes: 2 } });

    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Route gewist"));
    api.state.routes.push(routeOf(9, lines.three.id, [stops.church.id]));
    named("Ongedaan maken").click();

    await vi.waitFor(() => expect(toast()?.textContent).toContain("De route is niet teruggezet: je hebt het hoogste aantal routes bereikt."));
  });

  // No screen shows wiped routes: an undo that failed can be tried again
  // from the message that says so, which stays until it is closed.
  it("offers to try an undo again when it got no answer, and brings the same route back then", async () => {
    const { api } = await open();
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Route gewist"));
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    named("Ongedaan maken").click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Het is niet zeker of de route teruggezet is: er kwam geen antwoord. Probeer het opnieuw."));
    // Not sure is orange (3.9b, choice 4).
    expect(toast()?.className).toContain("toast--warning");
    expect(rows()).toHaveLength(1);

    delete api.hooks.before;
    named("Opnieuw proberen").click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Route teruggezet"));
    expect(rows()).toHaveLength(2);
    expect(api.state.routes.filter((route) => !route.deleted)).toHaveLength(2);
  });

  // Rule 7: a wipe without an answer may have come through. It is "not
  // sure", never "not wiped" (3.9b, choice 6), and offers the same wipe.
  it("says that it does not know whether the route is wiped when the server does not answer, and offers the same wipe again", async () => {
    const { api } = await open();
    api.hooks.before = (request) => (request.method === "DELETE" ? "offline" : undefined);
    named("Wis", rows()[0]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("routes.wipeUnknown")));
    expect(toast()?.className).toContain("toast--warning");
    expect(rows()).toHaveLength(2);
    delete api.hooks.before;
    named("Opnieuw proberen", toast() ?? document).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Route gewist"));
    expect(rows()).toHaveLength(1);
  });

  // Rule 9: a refusal for good can never go through, so the same undo is
  // not offered again (3.9b, outcome.ts).
  it("offers no other try when the server refuses an undo of a route for good", async () => {
    const { api } = await open();
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Route gewist"));
    api.hooks.before = (request) => (request.method === "PUT" ? { status: 400, body: { code: "validation_failed" } } : undefined);
    named("Ongedaan maken").click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("routes.undoRefused")));
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
  });

  // Room may come back: the same undo is offered again.
  it("offers to try again when the account was full, and brings the route back once there is room", async () => {
    const { api } = await open({ settings: { own_routes: 2 } });
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Route gewist"));
    api.state.routes.push(routeOf(9, lines.three.id, [stops.church.id]));
    named("Ongedaan maken").click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("je hebt het hoogste aantal routes bereikt"));

    api.state.routes.pop();
    named("Opnieuw proberen").click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Route teruggezet"));
  });

  // Another device brought the route back and changed it: an undo on the
  // version of the tombstone stays refused, however often it is tried, and
  // the list kept hiding a route that was back. So no other try is offered
  // there: the list loads again, shows the route as it is, and says so (a
  // finding of the review of this pull request).
  describe("an undo that another device was ahead of", () => {
    async function ahead(options: Parameters<typeof open>[0] = {}) {
      const opened = await open(options);
      named("Wis", rows()[0]).click();
      await vi.waitFor(() => expect(toast()?.textContent).toContain("Route gewist"));
      const back = opened.api.state.routes.find((route) => route.id === playedId(302))!;
      Object.assign(back, { deleted: false, stop_ids: [stops.station.id, stops.church.id], version: 950 });
      return opened;
    }

    it("loads the list again and says so, without another try", async () => {
      const { api } = await ahead();
      named("Ongedaan maken").click();

      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("routes.undoConflict")));
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De route is niet teruggezet: ze is intussen op een ander toestel gewijzigd. Je routes zijn opnieuw geladen.");
      // The route is back in the list, as the other device left it.
      expect(rows()).toHaveLength(2);
      expect(texts(inRoutes(".list-row__meta"))[0]).toContain("2 haltes");
      // Only the cross: nothing to try again.
      expect(toast()?.querySelectorAll("button")).toHaveLength(1);
      expect(api.writes().filter((write) => write.startsWith("PUT /v1/routes"))).toHaveLength(1);
    });

    // Codex on #77: a read that overtook the answer to the wipe brought the
    // route back, as another device restored it with other stops. The undo
    // writes on the version of its own wipe, so the other device's stops stay.
    it("keeps its undo on the version of its own wipe when a newer route came in before the answer", async () => {
      const { api, app } = await open();
      let release = () => {};
      api.hooks.answered = (request) => (request.method === "DELETE" ? new Promise<void>((resolve) => (release = resolve)) : undefined);
      named("Wis", rows()[0]).click();
      await vi.waitFor(() => expect(api.state.routes.find((route) => route.id === playedId(302))?.deleted).toBe(true));
      const back = api.state.routes.find((route) => route.id === playedId(302))!;
      const wipedAt = back.version;
      Object.assign(back, { deleted: false, stop_ids: [stops.station.id, stops.church.id], version: 950 });
      await app.client.load();
      delete api.hooks.answered;
      release();
      await vi.waitFor(() => expect(toast()?.textContent).toContain("Route gewist"));

      named("Ongedaan maken").click();

      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("routes.undoConflict")));
      expect(api.calls.filter((call) => call.method === "PUT").at(-1)?.body).toMatchObject({ base_version: wipedAt });
      expect(api.state.routes.find((route) => route.id === playedId(302))).toMatchObject({ stop_ids: [stops.station.id, stops.church.id], version: 950 });
    });

    // A route the server no longer finds at all is the same to the list.
    it("does the same when the server no longer finds the route", async () => {
      const { api } = await open();
      named("Wis", rows()[0]).click();
      await vi.waitFor(() => expect(toast()?.textContent).toContain("Route gewist"));
      api.hooks.before = (request) => (request.method === "PUT" ? { status: 404, body: { code: "not_found" } } : undefined);
      named("Ongedaan maken").click();

      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("routes.undoConflict")));
      expect(toast()?.querySelectorAll("button")).toHaveLength(1);
    });

    it("says that the routes could not be loaded again when they could not", async () => {
      const { api } = await ahead();
      api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
      named("Ongedaan maken").click();

      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("routes.undoConflictNotLoaded")));
      expect(rows()).toHaveLength(1);
      expect(toast()?.querySelectorAll("button")).toHaveLength(1);
    });

    it("offers to sign in, and says nothing more, when the session is gone by the time the list loads again", async () => {
      const { api } = await ahead();
      api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? { status: 401, body: { code: "unauthenticated" } } : undefined);
      named("Ongedaan maken").click();

      await vi.waitFor(() => expect(named("Aanmelden met Google")).toBeTruthy());
      await new Promise((settle) => setTimeout(settle, 20));
      expect(toast()).toBeNull();
    });
  });

  it("shows the sign-in when the session is gone", async () => {
    const { api } = await open();
    api.state.signedIn = false;

    named("Wis", rows()[0]).click();

    await vi.waitFor(() => expect(named("Aanmelden met Google")).toBeTruthy());
    expect(toast()).toBeNull();
  });

  it("shows nothing of a wipe to someone who went elsewhere meanwhile", async () => {
    let onShow = true;
    const { api } = await open({}, () => onShow);
    const held: (() => void)[] = [];
    api.hooks.wait = (request) => (request.method === "DELETE" ? new Promise<void>((resolve) => held.push(resolve)) : undefined);

    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(held).toHaveLength(1));
    onShow = false;
    held[0]?.();
    await vi.waitFor(() => expect(api.state.routes.find((route) => route.id === playedId(302))?.deleted).toBe(true));
    await settle();

    expect(toast()).toBeNull();
    expect(rows()).toHaveLength(2);
  });
});

// Lines and stops that no route uses, often made by the ride form: shown
// under the routes and wiped there, once no ride uses them either, with an
// undo (step 3.9, Beslissingen 2026-12-26).
describe("lines and stops without a route", () => {
  const free = lineOf(3, "4");
  const inRide = lineOf(4, "9", "tram");
  const bridge = stopOf(4, "Teststad Brug");
  const park = stopOf(5, "Teststad Park", "Voorbeeldgem");
  const loose = {
    lines: [...network.lines, free, inRide],
    stops: [...network.stops, bridge, park],
    rides: [rideOf(1, { line_id: inRide.id, from_stop_id: park.id, to_stop_id: stops.station.id })],
  };
  const lineRows = () => [...document.querySelectorAll<HTMLElement>('[aria-label="Lijnen zonder route"] .list-row')];
  const stopRows = () => [...document.querySelectorAll<HTMLElement>('[aria-label="Haltes zonder route"] .list-row')];
  const titles = (found: HTMLElement[]) => found.map((row) => row.querySelector(".list-row__title")?.textContent);
  const metas = (found: HTMLElement[]) => found.map((row) => row.querySelector(".list-row__meta")?.textContent ?? "");
  const wipes = (found: HTMLElement[]) => found.map((row) => [...row.querySelectorAll("button")].map((control) => control.textContent));

  it("shows them under the routes, and why one in a ride cannot be wiped yet", async () => {
    await open(loose);

    expect(texts("h2")).toEqual(["Je routes", "Lijnen en haltes zonder route"]);
    expect(texts("h3")).toEqual(["Lijnen", "Haltes"]);
    expect(titles(lineRows())).toEqual(["4Lijn 4 Bus", "9Lijn 9 Tram"]);
    expect(metas(lineRows())).toEqual(["", "In 1 rit: wis of wijzig die eerst"]);
    expect(wipes(lineRows())).toEqual([["Wis"], []]);
    expect(titles(stopRows())).toEqual(["Teststad Brug", "Teststad Park"]);
    expect(metas(stopRows())).toEqual(["", "Voorbeeldgem · In 1 rit: wis of wijzig die eerst"]);
    expect(wipes(stopRows())).toEqual([["Wis"], []]);
    expect(named("Wis", lineRows()[0]).getAttribute("aria-label")).toBe("Wis lijn 4 (bus)");
    expect(named("Wis", stopRows()[0]).getAttribute("aria-label")).toBe("Wis halte Teststad Brug");
    // The routes stay as they were.
    expect(document.querySelector(".section-header__count")?.textContent).toBe("2 routes");
  });

  // Who tidies up wipes a line, a stop and a route in a row: one undo brings
  // them all back, the last one first (Beslissingen, 2026-12-27).
  it("undoes a line, a stop and a route wiped in a row together, the last one first", async () => {
    const { api } = await open(loose);
    named("Wis", lineRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Lijn gewist"));
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("1 lijn en 1 halte gewist"));
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("1 route, 1 lijn en 1 halte gewist"));
    expect(toast()?.className).not.toContain("toast--success");

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("1 route, 1 lijn en 1 halte teruggezet"));
    const puts = api.calls.filter((call) => call.method === "PUT").map((call) => call.url.split("/")[2]);
    expect(puts).toEqual(["routes", "stops", "lines"]);
    expect(titles(lineRows())).toEqual(["4Lijn 4 Bus", "9Lijn 9 Tram"]);
    expect(titles(stopRows())).toEqual(["Teststad Brug", "Teststad Park"]);
    expect(rows()).toHaveLength(2);
  });

  // A route wiped before its line needs that line back first. When the line
  // gets no answer, the route is refused for now, not for good: it is offered
  // again with the line, and comes back once the line does (Codex on #97).
  it("offers a route again with its line when the line did not come back yet", async () => {
    const { api } = await open();
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Route gewist"));
    named("Wis", lineRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("1 route en 1 lijn gewist"));
    api.hooks.before = (request) => (request.method === "PUT" && request.url.startsWith("/v1/lines/") ? "offline" : undefined);

    named("Ongedaan maken", toast() ?? document).click();
    await vi.waitFor(() => expect(named("Opnieuw proberen", toast() ?? document)).toBeTruthy());
    // The list shows line 3 first: its route is the one wiped.
    expect(api.state.routes.find((route) => route.id === routes[1]?.id)?.deleted).toBe(true);

    delete api.hooks.before;
    named("Opnieuw proberen", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("1 route en 1 lijn teruggezet"));
    expect(api.state.routes.find((route) => route.id === routes[1]?.id)?.deleted).toBe(false);
    expect(rows()).toHaveLength(2);
  });

  // A route waits only for a line or a stop of its own in the same undo.
  // Another route without an answer cannot bring back a line wiped
  // elsewhere: the route is said as not back, and not offered again
  // (Codex on #94).
  it("says a route is not back once its line is wiped elsewhere, also beside a route without an answer", async () => {
    const { api } = await open();
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Route gewist"));
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 routes gewist"));
    // The list showed line 3 first: its route is the one wiped first.
    const [late, gone] = [routes[0]?.id ?? "", routes[1]?.id ?? ""];
    Object.assign(api.state.lines.find((line) => line.id === lines.three.id)!, { deleted: true, version: 950 });
    api.hooks.before = (request) => (request.method === "PUT" && request.url.endsWith(late) ? "offline" : undefined);

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() =>
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe(
        "Niet teruggezet: 1 route met een gewiste lijn of halte. Niet zeker voor 1 route: er kwam geen antwoord. Probeer het opnieuw. Je routes zijn opnieuw geladen.",
      ),
    );
    delete api.hooks.before;
    named("Opnieuw proberen", toast() ?? document).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Route teruggezet"));
    expect(api.calls.filter((call) => call.method === "PUT" && call.url.endsWith(gone))).toHaveLength(1);
  });

  // Two stops wiped in a row that share a segment: the first one took it
  // along. Its undo writes the segment once both stops are back: when the
  // other stop got no answer, the segment waits for it and is offered again
  // with it, never counted as lost (Codex on #97).
  it("offers a segment again with the other stop it needs when that stop did not come back yet", async () => {
    const [east, west] = [stopOf(6, "Teststad Oost"), stopOf(7, "Teststad West")];
    const { api } = await open({ stops: [...network.stops, east, west], segments: [...structuredClone(segments), segmentOf(east.id, west.id, 500, 60)] });
    const stopRow = (name: string) => stopRows().find((row) => row.textContent?.includes(name))!;
    named("Wis", stopRow("Teststad Oost")).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Halte gewist"));
    named("Wis", stopRow("Teststad West")).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 haltes gewist"));
    api.hooks.before = (request) => (request.method === "PUT" && request.url === `/v1/stops/${west.id}` ? "offline" : undefined);

    named("Ongedaan maken", toast() ?? document).click();
    await vi.waitFor(() => expect(named("Opnieuw proberen", toast() ?? document)).toBeTruthy());
    delete api.hooks.before;
    named("Opnieuw proberen", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 haltes teruggezet"));
    const [a, b] = [east.id, west.id].sort();
    expect(api.state.segments.find((segment) => segment.stop_a_id === a && segment.stop_b_id === b)).toMatchObject({ deleted: false, distance_m: 500, duration_s: 60 });
  });

  // A wipe that wrote nothing, as when its read failed, leaves the Wis of its
  // row ready for another try (Codex on #97).
  it("gives the Wis of a line back when it could not read first", async () => {
    const { api } = await open(loose);
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    named("Wis", lineRows()[0]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("routes.loose.line.wipeFailed")));
    expect(named("Wis", lineRows()[0]).hasAttribute("disabled")).toBe(false);
  });

  it("is not there while every line and stop is on a route", async () => {
    await open();

    expect(texts("h2")).toEqual(["Je routes"]);
  });

  it("counts only the live rides and routes", async () => {
    await open({
      ...loose,
      rides: [rideOf(1, { line_id: inRide.id, from_stop_id: park.id, to_stop_id: stops.station.id, deleted: true })],
      routes: [...routes, routeOf(3, free.id, [bridge.id, stops.station.id], { deleted: true })],
    });

    expect(titles(lineRows())).toEqual(["4Lijn 4 Bus", "9Lijn 9 Tram"]);
    expect(wipes(lineRows())).toEqual([["Wis"], ["Wis"]]);
    expect(wipes(stopRows())).toEqual([["Wis"], ["Wis"]]);
  });

  it("wipes a line at once on the version it saw, and brings the same line back", async () => {
    const { api } = await open(loose);

    named("Wis", lineRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Lijn gewist"));
    expect(api.writes().at(-1)).toBe(`DELETE /v1/lines/${free.id}?base_version=${String(free.version)}`);
    expect(titles(lineRows())).toEqual(["9Lijn 9 Tram"]);

    named("Ongedaan maken").click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Lijn teruggezet"));
    const back = api.calls.at(-1);
    expect(back?.url).toBe(`/v1/lines/${free.id}`);
    expect(back?.body).toEqual({ public_number: "4", mode: "bus", base_version: api.state.lines.find((line) => line.id === free.id)!.version - 1 });
    expect(titles(lineRows())).toEqual(["4Lijn 4 Bus", "9Lijn 9 Tram"]);
  });

  // The server wipes the segments of a stop with it. An undo brings back
  // the stop and then each segment as it was, on the version of its
  // tombstone (Beslissingen 2026-12-27).
  it("wipes a stop and its segments, and brings back the same stop and its segments", async () => {
    const held = segmentOf(bridge.id, stops.church.id, 400, 60, 410);
    const { api } = await open({ ...loose, segments: [...segments, held] });

    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    expect(api.writes().at(-1)).toBe(`DELETE /v1/stops/${bridge.id}?base_version=${String(bridge.version)}`);
    expect(titles(stopRows())).toEqual(["Teststad Park"]);
    const wiped = api.state.segments.find((segment) => segment.stop_a_id === held.stop_a_id && segment.stop_b_id === held.stop_b_id)!;
    expect(wiped).toMatchObject({ deleted: true });

    named("Ongedaan maken").click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte teruggezet"));
    const puts = api.calls.filter((call) => call.method === "PUT");
    expect(puts.map((call) => call.url)).toEqual([`/v1/stops/${bridge.id}`, `/v1/segments/${held.stop_a_id}/${held.stop_b_id}`]);
    expect(puts[0]?.body).toEqual({ name: "Teststad Brug", municipality: null, base_version: api.state.stops.find((stop) => stop.id === bridge.id)!.version - 1 });
    expect(puts[1]?.body).toEqual({ distance_m: 400, duration_s: 60, base_version: wiped.version });
    expect(api.state.segments.find((segment) => segment.stop_a_id === held.stop_a_id && segment.stop_b_id === held.stop_b_id)).toMatchObject({
      distance_m: 400,
      duration_s: 60,
      deleted: false,
    });
    expect(titles(stopRows())).toEqual(["Teststad Brug", "Teststad Park"]);
  });

  // Two rows wiped right after each other: each wipe reads first, and its
  // undo is kept only when its tombstone takes the number right after that
  // read. Found in a review of the whole code: both read before either was
  // written, the second took a number too far, was taken for a change on
  // another device and offered no undo, and its message pushed away the
  // undo of the first. The segments of both stops were lost with them.
  it("wipes two stops clicked right after each other one after the other, and brings both back with their segments", async () => {
    const lane = stopOf(6, "Teststad Laan");
    const held = [segmentOf(bridge.id, stops.church.id, 400, 60, 410), segmentOf(lane.id, stops.market.id, 300, 30, 411)];
    const { api } = await open({ ...loose, stops: [...loose.stops, lane], segments: [...segments, ...held] });
    const pair = (each: (typeof held)[number]) => api.state.segments.find((segment) => segment.stop_a_id === each.stop_a_id && segment.stop_b_id === each.stop_b_id)!;

    named("Wis", stopRows()[0]).click();
    named("Wis", stopRows()[1]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 haltes gewist"));
    expect(titles(stopRows())).toEqual(["Teststad Park"]);
    expect(held.map((each) => pair(each).deleted)).toEqual([true, true]);

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 haltes teruggezet"));
    expect(titles(stopRows())).toEqual(["Teststad Brug", "Teststad Laan", "Teststad Park"]);
    expect(held.map((each) => pair(each))).toMatchObject([
      { distance_m: 400, duration_s: 60, deleted: false },
      { distance_m: 300, duration_s: 30, deleted: false },
    ]);
  });

  it("says how many segments could not come back, without another try for those", async () => {
    const [toChurch, toMarket] = [segmentOf(bridge.id, stops.church.id, 400, 60, 410), segmentOf(bridge.id, stops.market.id, 300, 30, 411)];
    const { api } = await open({ ...loose, segments: [...segments, toChurch, toMarket] });
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    // Another device wrote one pair since, and wiped the other stop of the other.
    const pair = (held: typeof toChurch) => api.state.segments.find((segment) => segment.stop_a_id === held.stop_a_id && segment.stop_b_id === held.stop_b_id)!;
    Object.assign(pair(toChurch), { distance_m: 450, deleted: false, version: 950 });
    Object.assign(api.state.stops.find((stop) => stop.id === stops.market.id)!, { deleted: true, version: 951 });

    named("Ongedaan maken").click();

    await vi.waitFor(() =>
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe(
        "De halte is teruggezet, maar 2 van haar stukjes niet: ze zijn intussen op een ander toestel gewijzigd, of hun andere halte is gewist.",
      ),
    );
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
    expect(pair(toChurch)).toMatchObject({ distance_m: 450, version: 950 });
    expect(pair(toMarket)).toMatchObject({ deleted: true });
  });

  it("offers to try the segments again when they got no answer, and brings them back then", async () => {
    const held = segmentOf(bridge.id, stops.church.id, 400, 60, 410);
    const { api } = await open({ ...loose, segments: [...segments, held] });
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    api.hooks.before = (request) => (request.method === "PUT" && request.url.startsWith("/v1/segments/") ? "offline" : undefined);

    named("Ongedaan maken").click();
    await vi.waitFor(() =>
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De halte is teruggezet, maar het is niet zeker of haar stukje terug is. Probeer het opnieuw."),
    );
    expect(titles(stopRows())).toEqual(["Teststad Brug", "Teststad Park"]);

    delete api.hooks.before;
    named("Opnieuw proberen").click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte teruggezet"));
    expect(api.state.segments.find((segment) => segment.stop_a_id === held.stop_a_id && segment.stop_b_id === held.stop_b_id)).toMatchObject({ deleted: false, distance_m: 400 });
    expect(api.state.stops.filter((stop) => stop.id === bridge.id)).toHaveLength(1);
  });

  it("says that a ride took it meanwhile, once the list is loaded again, and shows why", async () => {
    const { api } = await open(loose);
    api.state.rides.push(rideOf(2, { line_id: free.id, version: 950 }));

    named("Wis", lineRows()[0]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De lijn is niet gewist: ze zit intussen in een rit of een route. Je routes zijn opnieuw geladen."));
    expect(metas(lineRows())).toEqual(["In 1 rit: wis of wijzig die eerst", "In 1 rit: wis of wijzig die eerst"]);
    expect(wipes(lineRows())).toEqual([[], []]);
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
  });

  it("says that another device changed it, once the list is loaded again", async () => {
    const { api } = await open(loose);
    Object.assign(api.state.stops.find((stop) => stop.id === bridge.id)!, { name: "Teststad Nieuwe Brug", version: 950 });

    named("Wis", stopRows()[0]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De halte is niet gewist: ze is intussen op een ander toestel gewijzigd. Je routes zijn opnieuw geladen."));
    expect(titles(stopRows())).toEqual(["Teststad Nieuwe Brug", "Teststad Park"]);
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(api.writes().at(-1)).toBe(`DELETE /v1/stops/${bridge.id}?base_version=950`));
  });

  it("says when the list could not be loaded again", async () => {
    const { api } = await open(loose);
    let reads = 0;
    // The read before the wipe comes through; the one after the refusal not.
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") && (reads += 1) > 1 ? "offline" : undefined);
    api.hooks.wait = (request) => {
      if (request.method === "DELETE") api.state.rides.push(rideOf(2, { line_id: free.id, version: 950 }));
      return undefined;
    };

    named("Wis", lineRows()[0]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De lijn is niet gewist: ze zit intussen in een rit of een route. Je routes konden niet opnieuw geladen worden."));
  });

  it("offers to try a wipe again when it got no answer", async () => {
    const { api } = await open(loose);
    api.hooks.before = (request) => (request.method === "DELETE" ? "offline" : undefined);

    named("Wis", lineRows()[0]).click();
    // The server may have wiped it: never "not wiped" without an answer.
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Het is niet zeker of de lijn gewist is: er kwam geen antwoord. Probeer het opnieuw."));

    delete api.hooks.before;
    named("Wis", lineRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Lijn gewist"));
  });

  it("offers to try an undo again when it got no answer, or the account was full", async () => {
    const { api } = await open({ ...loose, settings: { own_stops: 5 } });
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    named("Ongedaan maken").click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Het is niet zeker of de halte teruggezet is: er kwam geen antwoord. Probeer het opnieuw."));

    delete api.hooks.before;
    api.state.stops.push(stopOf(6, "Teststad Haven"));
    named("Opnieuw proberen").click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De halte is niet teruggezet: je hebt het hoogste aantal eigen haltes bereikt."));

    api.state.stops.pop();
    named("Opnieuw proberen").click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte teruggezet"));
  });

  // A stop of the same name made meanwhile, as by a ride on another device:
  // the undo stays refused however often it is tried (stop_name_taken).
  it("does not bring a stop back once another stop has its name, and says so without another try", async () => {
    const { api } = await open(loose);
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    api.state.stops.push({ ...stopOf(6, "teststad brug"), version: 950 });

    named("Ongedaan maken").click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De halte is niet teruggezet: je hebt intussen een andere halte met die naam. Je routes zijn opnieuw geladen."));
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
    expect(titles(stopRows())).toEqual(["teststad brug", "Teststad Park"]);
  });

  it("shows the sign-in when the session is gone", async () => {
    const { api } = await open(loose);
    api.state.signedIn = false;

    named("Wis", lineRows()[0]).click();

    await vi.waitFor(() => expect(named("Aanmelden met Google")).toBeTruthy());
    expect(toast()).toBeNull();
  });

  it("shows nothing of a wipe to someone who went elsewhere meanwhile", async () => {
    let onShow = true;
    const { api } = await open(loose, () => onShow);
    const held: (() => void)[] = [];
    api.hooks.wait = (request) => (request.method === "DELETE" ? new Promise<void>((resolve) => held.push(resolve)) : undefined);

    named("Wis", lineRows()[0]).click();
    await vi.waitFor(() => expect(held).toHaveLength(1));
    onShow = false;
    held[0]?.();
    await vi.waitFor(() => expect(api.state.lines.find((line) => line.id === free.id)?.deleted).toBe(true));
    await settle();

    expect(toast()).toBeNull();
    expect(lineRows()).toHaveLength(2);
  });

  it("keeps the keyboard on the wipe it was on when the list draws again", async () => {
    const { app } = await open(loose);
    const control = named("Wis", stopRows()[0]);
    control.focus();

    // A write of another screen that ends while the list is on show.
    await app.client.putSegment(stops.station.id, stops.church.id, { distance_m: 300, duration_s: 60, base_version: 0 });
    expect(document.activeElement).not.toBe(control);

    expect(document.activeElement?.textContent).toBe("Wis");
    expect(stopRows()[0]?.contains(document.activeElement)).toBe(true);
  });

  // Codex on #88: a segment another device wiped after the list loaded, and
  // before the stop was wiped, is no part of that wipe: the server wipes only
  // live segments. The list reads first, and an undo leaves that one wiped.
  it("leaves a segment wiped that another device wiped before the stop was", async () => {
    const [toChurch, toMarket] = [segmentOf(bridge.id, stops.church.id, 400, 60, 410), segmentOf(bridge.id, stops.market.id, 300, 30, 411)];
    const { api } = await open({ ...loose, segments: [...segments, toChurch, toMarket] });
    const pair = (held: typeof toChurch) => api.state.segments.find((segment) => segment.stop_a_id === held.stop_a_id && segment.stop_b_id === held.stop_b_id)!;
    Object.assign(pair(toChurch), { deleted: true, version: 950 });

    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    named("Ongedaan maken").click();

    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte teruggezet"));
    expect(pair(toChurch)).toMatchObject({ deleted: true, version: 950 });
    expect(pair(toMarket)).toMatchObject({ deleted: false, distance_m: 300 });
    expect(api.calls.filter((call) => call.method === "PUT").map((call) => call.url)).toEqual([
      `/v1/stops/${bridge.id}`,
      `/v1/segments/${toMarket.stop_a_id}/${toMarket.stop_b_id}`,
    ]);
  });

  // Codex on #88: a wipe of a stop that came through while its answer got
  // lost took its segments along. The next try finds the stop and those
  // segments wiped, and its undo still brings them back.
  it("keeps the segments of a stop whose wipe came through without an answer, for the undo of the next try", async () => {
    const held = segmentOf(bridge.id, stops.church.id, 400, 60, 410);
    const { api } = await open({ ...loose, segments: [...segments, held] });
    api.hooks.after = (request) => (request.method === "DELETE" ? "offline" : undefined);
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Het is niet zeker of de halte gewist is: er kwam geen antwoord. Probeer het opnieuw."));
    delete api.hooks.after;

    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    named("Ongedaan maken").click();

    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte teruggezet"));
    expect(api.state.stops.find((stop) => stop.id === bridge.id)).toMatchObject({ deleted: false });
    expect(api.state.segments.find((segment) => segment.stop_a_id === held.stop_a_id && segment.stop_b_id === held.stop_b_id)).toMatchObject({
      deleted: false,
      distance_m: 400,
    });
  });

  // Codex on #88: once a read showed the stop wiped, its row is gone from
  // the list. A wipe without an answer is tried again from its message, so
  // the undo can still be reached.
  it("offers to try a wipe without an answer again from its message, also once the row is gone", async () => {
    const held = segmentOf(bridge.id, stops.church.id, 400, 60, 410);
    const { api } = await open({ ...loose, segments: [...segments, held] });
    api.hooks.after = (request) => (request.method === "DELETE" ? "offline" : undefined);
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toContain("Het is niet zeker of de halte gewist is"));
    delete api.hooks.after;
    // The second try reads, and finds the stop wiped: its row goes.
    api.hooks.before = (request) => (request.method === "DELETE" ? "offline" : undefined);
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(titles(stopRows())).toEqual(["Teststad Park"]));
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toContain("Het is niet zeker of de halte gewist is"));
    delete api.hooks.before;

    named("Opnieuw proberen").click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    named("Ongedaan maken").click();

    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte teruggezet"));
    expect(titles(stopRows())).toEqual(["Teststad Brug", "Teststad Park"]);
    expect(api.state.segments.find((segment) => segment.stop_a_id === held.stop_a_id && segment.stop_b_id === held.stop_b_id)).toMatchObject({
      deleted: false,
      distance_m: 400,
    });
  });

  // Codex on #88: the read before the wipe and the wipe are two requests.
  // Only the server knows which segments its wipe took along, and its answer
  // names them: an undo brings back those, on those versions, and no other.
  it("brings back only the segments the server says its wipe took along", async () => {
    const [toChurch, toMarket] = [segmentOf(bridge.id, stops.church.id, 400, 60, 410), segmentOf(bridge.id, stops.market.id, 300, 30, 411)];
    const { api } = await open({ ...loose, segments: [...segments, toChurch, toMarket] });
    const pair = (held: typeof toChurch) => api.state.segments.find((segment) => segment.stop_a_id === held.stop_a_id && segment.stop_b_id === held.stop_b_id)!;
    // Between the read and the wipe, another device wipes one segment of
    // the stop, and adds another that this list never read.
    const park = stopOf(7, "Teststad Parking");
    api.state.stops.push(park);
    api.hooks.wait = (request) => {
      if (request.method !== "DELETE") return undefined;
      Object.assign(pair(toChurch), { deleted: true, version: 950 });
      api.state.segments.push(segmentOf(bridge.id, park.id, 200, 20, 951));
      return undefined;
    };

    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    delete api.hooks.wait;
    named("Ongedaan maken").click();

    await vi.waitFor(() =>
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe(
        "De halte is teruggezet, maar 1 van haar stukjes niet: het is intussen op een ander toestel gewijzigd, of zijn andere halte is gewist.",
      ),
    );
    expect(pair(toChurch)).toMatchObject({ deleted: true, version: 950 });
    expect(pair(toMarket)).toMatchObject({ deleted: false, distance_m: 300 });
    expect(api.calls.filter((call) => call.method === "PUT").map((call) => call.url)).toEqual([
      `/v1/stops/${bridge.id}`,
      `/v1/segments/${toMarket.stop_a_id}/${toMarket.stop_b_id}`,
    ]);
  });

  // Codex on #88: the values of a segment are those the list read only if
  // nothing was written to the account between the read and the wipe. A
  // change from another device in between is not written over with the old
  // values: the segment counts as one that cannot come back.
  it("brings back no segment whose values another device changed between the read and the wipe", async () => {
    const kept = segmentOf(bridge.id, stops.church.id, 400, 60, 410);
    const { api } = await open({ ...loose, segments: [...segments, kept] });
    const pair = () => api.state.segments.find((segment) => segment.stop_a_id === kept.stop_a_id && segment.stop_b_id === kept.stop_b_id)!;
    api.hooks.wait = (request) => {
      if (request.method !== "DELETE") return undefined;
      delete api.hooks.wait;
      api.handle({ method: "PUT", url: `/v1/segments/${kept.stop_a_id}/${kept.stop_b_id}`, body: { distance_m: 450, duration_s: 60, base_version: pair().version } });
      return undefined;
    };

    named("Wis", stopRows()[0]).click();

    // Something was written in between: whether the values read are still
    // those the segments held, and the stop the one this list had, is not
    // known, so no undo is offered (Codex on #88).
    await vi.waitFor(() =>
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe(
        "De halte is gewist, maar intussen veranderde er iets op een ander toestel, dus ongedaan maken kan hier niet. Je routes zijn opnieuw geladen.",
      ),
    );
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
    expect(api.calls.filter((call) => call.method === "PUT").map((call) => call.url)).toEqual([`/v1/segments/${kept.stop_a_id}/${kept.stop_b_id}`]);
    expect(pair()).toMatchObject({ deleted: true, distance_m: 450 });
  });

  // Codex on #88: a retry that cannot read first, after a wipe that may
  // have come through, says that it is not sure, never that nothing is wiped.
  it("stays not sure when a retry of a wipe without an answer cannot read first", async () => {
    const { api } = await open(loose);
    api.hooks.after = (request) => (request.method === "DELETE" ? "offline" : undefined);
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toContain("Het is niet zeker of de halte gewist is"));
    delete api.hooks.after;
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);

    named("Opnieuw proberen").click();

    await vi.waitFor(() => expect(api.calls.filter((call) => call.url.startsWith("/v1/changes")).length).toBeGreaterThan(1));
    await settle();
    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Het is niet zeker of de halte gewist is: er kwam geen antwoord. Probeer het opnieuw.");
    delete api.hooks.before;
    named("Opnieuw proberen").click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
  });

  it("wipes no stop when it cannot read first, and says so", async () => {
    const { api } = await open(loose);
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);

    named("Wis", stopRows()[0]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De halte is niet gewist. Probeer het opnieuw."));
    expect(api.writes()).toEqual([]);
    expect(titles(stopRows())).toEqual(["Teststad Brug", "Teststad Park"]);
  });

  // Codex on #88: a segment whose write came through while its answer got
  // lost, and that another device wiped since, is not brought back over that
  // wipe by a next try. Every try writes on the version of the first.
  it("keeps a next try of a segment on the version of its first, so a wipe from another device stays", async () => {
    const held = segmentOf(bridge.id, stops.church.id, 400, 60, 410);
    const { api } = await open({ ...loose, segments: [...segments, held] });
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    const pair = () => api.state.segments.find((segment) => segment.stop_a_id === held.stop_a_id && segment.stop_b_id === held.stop_b_id)!;
    const firstBase = pair().version;
    api.hooks.after = (request) => (request.method === "PUT" && request.url.startsWith("/v1/segments/") ? "offline" : undefined);
    named("Ongedaan maken").click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toContain("niet zeker of haar stukje terug is"));
    delete api.hooks.after;
    // Another device wipes the segment the first try brought back.
    Object.assign(pair(), { deleted: true, version: 960 });

    named("Opnieuw proberen").click();

    await vi.waitFor(() =>
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe(
        "De halte is teruggezet, maar 1 van haar stukjes niet: het is intussen op een ander toestel gewijzigd, of zijn andere halte is gewist.",
      ),
    );
    expect(api.calls.filter((call) => call.method === "PUT" && call.url.startsWith("/v1/segments/")).map((call) => (call.body as { base_version: number }).base_version)).toEqual([
      firstBase,
      firstBase,
    ]);
    expect(pair()).toMatchObject({ deleted: true, version: 960 });
  });

  // Codex on #88: a segment that can never come back stays counted when a
  // next try brings the others back.
  it("still says a segment could not come back once a next try brought the others back", async () => {
    const [toChurch, toMarket] = [segmentOf(bridge.id, stops.church.id, 400, 60, 410), segmentOf(bridge.id, stops.market.id, 300, 30, 411)];
    const { api } = await open({ ...loose, segments: [...segments, toChurch, toMarket] });
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    const pair = (held: typeof toChurch) => api.state.segments.find((segment) => segment.stop_a_id === held.stop_a_id && segment.stop_b_id === held.stop_b_id)!;
    Object.assign(pair(toChurch), { distance_m: 450, deleted: false, version: 950 });
    api.hooks.before = (request) => (request.method === "PUT" && request.url === `/v1/segments/${toMarket.stop_a_id}/${toMarket.stop_b_id}` ? "offline" : undefined);
    named("Ongedaan maken").click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toContain("niet zeker of haar stukje terug is"));

    delete api.hooks.before;
    named("Opnieuw proberen").click();

    await vi.waitFor(() =>
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe(
        "De halte is teruggezet, maar 1 van haar stukjes niet: het is intussen op een ander toestel gewijzigd, of zijn andere halte is gewist.",
      ),
    );
    expect(pair(toMarket)).toMatchObject({ deleted: false, distance_m: 300 });
  });

  // Codex on #88: a line another device changed and wiped since the list
  // loaded is no row to undo as the list had it: the server gives the
  // tombstone it has whatever version is named, and an undo would bring the
  // old name back over the other device's change. The list reads first.
  it("wipes nothing that another device changed or wiped since the list loaded, and says so", async () => {
    const { api } = await open(loose);
    Object.assign(api.state.lines.find((line) => line.id === free.id)!, { public_number: "4b", deleted: true, version: 950 });

    named("Wis", lineRows()[0]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De lijn is intussen op een ander toestel gewist. Je routes zijn opnieuw geladen."));
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
    expect(api.writes()).toEqual([]);
    expect(titles(lineRows())).toEqual(["9Lijn 9 Tram"]);
  });

  // Changed on another device and still there: a wipe would take a line
  // this list never showed, so nothing is wiped (Codex on #88). Until 3.9b
  // only a line wiped elsewhere had a test of its own.
  it("wipes nothing that another device changed since the list loaded, and shows it as it is", async () => {
    const { api } = await open(loose);
    Object.assign(api.state.lines.find((line) => line.id === free.id)!, { public_number: "4b", version: 950 });

    named("Wis", lineRows()[0]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("routes.loose.line.wipeConflict")));
    expect(api.writes()).toEqual([]);
    expect(titles(lineRows())).toEqual(["4bLijn 4b Bus", "9Lijn 9 Tram"]);
  });

  // A line reads first before it comes back, to see that no other line took
  // its number and kind. Without that read nothing is written, so the same
  // undo is offered again.
  it("offers an undo of a line again when it cannot read first, and brings it back then", async () => {
    const { api } = await open(loose);
    named("Wis", lineRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Lijn gewist"));
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("routes.loose.line.undoFailed")));
    expect(api.writes().filter((write) => write.startsWith("PUT"))).toEqual([]);
    delete api.hooks.before;
    named("Opnieuw proberen", toast() ?? document).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Lijn teruggezet"));
    expect(titles(lineRows())).toEqual(["4Lijn 4 Bus", "9Lijn 9 Tram"]);
  });

  it("offers no undo when another device changed and wiped the line between the read and the wipe", async () => {
    const { api } = await open(loose);
    api.hooks.wait = (request) => {
      if (request.method !== "DELETE") return undefined;
      delete api.hooks.wait;
      api.handle({ method: "PUT", url: `/v1/lines/${free.id}`, body: { public_number: "4b", mode: "bus", base_version: free.version } });
      const renamed = api.state.lines.find((line) => line.id === free.id)!;
      api.handle({ method: "DELETE", url: `/v1/lines/${free.id}?base_version=${String(renamed.version)}` });
      return undefined;
    };

    named("Wis", lineRows()[0]).click();

    await vi.waitFor(() =>
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe(
        "De lijn is gewist, maar intussen veranderde er iets op een ander toestel, dus ongedaan maken kan hier niet. Je routes zijn opnieuw geladen.",
      ),
    );
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
    expect(api.state.lines.find((line) => line.id === free.id)).toMatchObject({ public_number: "4b", deleted: true });
  });

  it("puts lines by their number and stops by their name, and counts a ride that ends at a stop", async () => {
    const tram = lineOf(5, "12", "tram");
    const market = stopOf(6, "Teststad Haven");
    await open({
      lines: [...network.lines, tram, inRide, free],
      stops: [...network.stops, park, bridge, market],
      rides: [rideOf(1, { line_id: lines.three.id, from_stop_id: stops.station.id, to_stop_id: market.id })],
    });

    expect(titles(lineRows())).toEqual(["4Lijn 4 Bus", "9Lijn 9 Tram", "12Lijn 12 Tram"]);
    expect(titles(stopRows())).toEqual(["Teststad Brug", "Teststad Haven", "Teststad Park"]);
    expect(metas(stopRows())).toEqual(["", "In 1 rit: wis of wijzig die eerst", "Voorbeeldgem"]);
    expect(wipes(stopRows())).toEqual([["Wis"], [], ["Wis"]]);
  });

  describe("an undo that another device was ahead of", () => {
    it("loads the list again and says so, without another try", async () => {
      const { api } = await open(loose);
      named("Wis", lineRows()[0]).click();
      await vi.waitFor(() => expect(toast()?.textContent).toContain("Lijn gewist"));
      Object.assign(api.state.lines.find((line) => line.id === free.id)!, { deleted: false, public_number: "4a", version: 950 });

      named("Ongedaan maken").click();

      await vi.waitFor(() =>
        expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De lijn is niet teruggezet: ze is intussen op een ander toestel gewijzigd. Je routes zijn opnieuw geladen."),
      );
      expect(toast()?.querySelectorAll("button")).toHaveLength(1);
      expect(titles(lineRows())).toEqual(["4aLijn 4a Bus", "9Lijn 9 Tram"]);
    });

    it("does the same when the server no longer finds it", async () => {
      const { api } = await open(loose);
      named("Wis", stopRows()[0]).click();
      await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
      api.hooks.before = (request) => (request.method === "PUT" ? { status: 404, body: { code: "not_found" } } : undefined);

      named("Ongedaan maken").click();

      await vi.waitFor(() =>
        expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De halte is niet teruggezet: ze is intussen op een ander toestel gewijzigd. Je routes zijn opnieuw geladen."),
      );
      expect(toast()?.querySelectorAll("button")).toHaveLength(1);
    });

    // As for a route (Codex on #77): a read that overtook the answer to the
    // wipe brought the line back, as another device restored and changed it.
    // The undo writes on the version of its own wipe, so that change stays.
    it("keeps its undo on the version of its own wipe when a newer line came in before the answer", async () => {
      const { api, app } = await open(loose);
      let release = () => {};
      api.hooks.answered = (request) => (request.method === "DELETE" ? new Promise<void>((resolve) => (release = resolve)) : undefined);
      named("Wis", lineRows()[0]).click();
      await vi.waitFor(() => expect(api.state.lines.find((line) => line.id === free.id)?.deleted).toBe(true));
      const back = api.state.lines.find((line) => line.id === free.id)!;
      const wipedAt = back.version;
      Object.assign(back, { deleted: false, public_number: "4a", version: 950 });
      await app.client.load();
      delete api.hooks.answered;
      release();
      await vi.waitFor(() => expect(toast()?.textContent).toContain("Lijn gewist"));

      named("Ongedaan maken").click();

      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toContain("De lijn is niet teruggezet: ze is intussen op een ander toestel gewijzigd."));
      expect(api.calls.filter((call) => call.method === "PUT").at(-1)?.body).toMatchObject({ base_version: wipedAt });
      expect(api.state.lines.find((line) => line.id === free.id)).toMatchObject({ public_number: "4a", version: 950 });
    });
  });

  // Two lines of one number and one kind cannot be told apart: the ride form
  // and the route maker refuse such a number. A line made meanwhile keeps the
  // wiped one from coming back.
  it("does not bring a line back once another line has its number and kind, and says so without another try", async () => {
    const { api } = await open(loose);
    named("Wis", lineRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Lijn gewist"));
    api.state.lines.push({ ...lineOf(6, " 4 "), version: 950 });

    named("Ongedaan maken").click();

    await vi.waitFor(() =>
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe(
        "De lijn is niet teruggezet: je hebt intussen een andere lijn met hetzelfde nummer en vervoermiddel. Je routes zijn opnieuw geladen.",
      ),
    );
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
    expect(api.calls.filter((call) => call.method === "PUT")).toEqual([]);
  });

  it("brings a line back when another line has its number but is a tram", async () => {
    const { api } = await open(loose);
    named("Wis", lineRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Lijn gewist"));
    api.state.lines.push({ ...lineOf(6, "4", "tram"), version: 950 });

    named("Ongedaan maken").click();

    await vi.waitFor(() => expect(toast()?.textContent).toContain("Lijn teruggezet"));
  });

  it("shows the sign-in when the session is gone by the time of an undo", async () => {
    const { api } = await open(loose);
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    api.state.signedIn = false;

    named("Ongedaan maken").click();

    await vi.waitFor(() => expect(named("Aanmelden met Google")).toBeTruthy());
    expect(toast()).toBeNull();
  });

  it("shows nothing of an undo to someone who went elsewhere meanwhile", async () => {
    let onShow = true;
    const { api } = await open(loose, () => onShow);
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    const held: (() => void)[] = [];
    api.hooks.wait = (request) => (request.method === "PUT" ? new Promise<void>((resolve) => held.push(resolve)) : undefined);

    named("Ongedaan maken").click();
    await vi.waitFor(() => expect(held).toHaveLength(1));
    onShow = false;
    held[0]?.();
    await vi.waitFor(() => expect(api.state.stops.find((stop) => stop.id === bridge.id)?.deleted).toBe(false));
    await settle();

    // The message of the wipe went with the click; no other came.
    expect(toast()?.textContent).not.toContain("teruggezet");
    expect(toast()?.classList.contains("toast--shown")).not.toBe(true);
  });

  // Codex on #88: an undo that was clicked is done, also for someone who
  // went elsewhere meanwhile, as a ride is kept when its form is left. Only
  // what the screen would show is left out.
  it("brings the segments of a stop back also when the visitor went elsewhere while the undo was on its way", async () => {
    let onShow = true;
    const kept = segmentOf(bridge.id, stops.church.id, 400, 60, 410);
    const { api } = await open({ ...loose, segments: [...segments, kept] }, () => onShow);
    named("Wis", stopRows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Halte gewist"));
    const held: (() => void)[] = [];
    api.hooks.wait = (request) => (request.method === "PUT" && request.url.startsWith("/v1/stops/") ? new Promise<void>((resolve) => held.push(resolve)) : undefined);

    named("Ongedaan maken").click();
    await vi.waitFor(() => expect(held).toHaveLength(1));
    onShow = false;
    held[0]?.();

    await vi.waitFor(() =>
      expect(api.state.segments.find((segment) => segment.stop_a_id === kept.stop_a_id && segment.stop_b_id === kept.stop_b_id)).toMatchObject({
        deleted: false,
        distance_m: 400,
      }),
    );
    await settle();
    expect(toast()?.textContent).not.toContain("teruggezet");
  });

  // Rule 9 of the client: an undo that can never succeed is not offered
  // again. A route or a ride comes back only on a live line and live stops.
  it("says that a route cannot come back once its line is wiped, without another try", async () => {
    const { api } = await open();
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Route gewist"));
    Object.assign(api.state.lines.find((line) => line.id === lines.three.id)!, { deleted: true, version: 950 });

    named("Ongedaan maken").click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De route is niet teruggezet: haar lijn of een halte is intussen gewist. Je routes zijn opnieuw geladen."));
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
  });
});

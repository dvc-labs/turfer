// @vitest-environment happy-dom
// The list of routes at /app/routes: each route with its line, its first and
// last stop, and what it knows and misses; a route is wiped at once and can
// come back. The server is the played API; e2e/routes.spec.ts drives the
// same screen in real browsers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showRoutes } from "../../apps/web/src/routes.ts";
import { appAround, lines, named, network, routeOf, segmentOf, still, stops, texts, toast, today } from "./app-fixture.ts";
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

const rows = () => [...document.querySelectorAll<HTMLElement>(".list-row")];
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
    expect(texts(".list-row__title")).toEqual(["3Lijn 3 Teststad Station →naar Voorbeeldgem Kerk", "70aLijn 70a Voorbeeldgem Kerk →naar Teststad Station"]);
    // A total only when every segment knows it: never a sum of a part.
    expect(texts(".list-row__meta")).toEqual(["3 haltes · 2 km · 2 min", "2 haltes · nog 1 stukje zonder afstand · nog 1 stukje zonder rittijd"]);
    expect(document.querySelector(".section-header__count")?.textContent).toBe("2 routes");
    expect(rows()[0]?.querySelector<HTMLElement>(".line-badge")?.style.getPropertyValue("--line-colour")).toBe("#0056A4");
  });

  it("says less than a minute for a route whose segments take nought minutes", async () => {
    await open({ routes: [routeOf(3, lines.three.id, [stops.market.id, stops.church.id])] });

    expect(texts(".list-row__meta")).toEqual(["2 haltes · 1,2 km · minder dan een minuut"]);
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
  it("wipes at once on the version it saw, and brings the same route back", async () => {
    const { api } = await open();

    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Route gewist"));
    expect(texts(".list-row__title")).toEqual(["70aLijn 70a Voorbeeldgem Kerk →naar Teststad Station"]);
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
    expect(texts(".list-row__meta")[0]).toBe("2 haltes · nog 1 stukje zonder afstand · nog 1 stukje zonder rittijd");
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

    await vi.waitFor(() => expect(toast()?.getAttribute("role")).toBe("alert"));
    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Het is niet zeker of de route teruggezet is: er kwam geen antwoord. Probeer het opnieuw.");
    expect(rows()).toHaveLength(1);

    delete api.hooks.before;
    named("Opnieuw proberen").click();
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Route teruggezet"));
    expect(rows()).toHaveLength(2);
    expect(api.state.routes.filter((route) => !route.deleted)).toHaveLength(2);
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

// @vitest-environment happy-dom
// The route maker at /app/routes/new and /app/routes/edit: the line, its
// colour, the stops in order with up, down and wipe, and between two stops
// the distance and the duration of their segment. It writes in one go: the
// line, new stops, the colour, the route, and the segments that changed.
// The rules of api/client.md each have a test here. The server is the
// played API; e2e/routes.spec.ts drives the same screen in real browsers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../apps/web/src/api.ts";
import { showNewRoute, showRouteEdit } from "../../apps/web/src/route-form.ts";
import { appAround, fieldOf, lines, named, network, routeOf, segmentOf, still, stopOf, stops, t, texts, toast, today, type } from "./app-fixture.ts";
import { type PlayedOptions, playedApi, playedFetch, playedId } from "./played-api.ts";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

afterEach(() => vi.restoreAllMocks());

const route = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, stops.church.id]);
const segments = [segmentOf(stops.station.id, stops.market.id, 800, 120), segmentOf(stops.market.id, stops.church.id, 1200, 0)];

async function openNew(options: Partial<PlayedOptions> = {}, onShow: () => boolean = still) {
  const api = playedApi({ today, ...network, segments: structuredClone(segments), ...options });
  const { app, went } = appAround(api);
  await showNewRoute(app, onShow);
  return { api, app, went };
}

async function openEdit(options: Partial<PlayedOptions> = {}, onShow: () => boolean = still) {
  const api = playedApi({ today, ...network, routes: [structuredClone(route)], segments: structuredClone(segments), ...options });
  const { app, went } = appAround(api, { search: `?id=${route.id}` });
  await showRouteEdit(app, onShow);
  return { api, app, went };
}

const ladder = () => texts(".route-stops__name");
const inputOf = (label: string) => fieldOf(label);
const distanceOf = (from: string, to: string) => inputOf(`Afstand van ${from} naar ${to}, in km`);
const durationOf = (from: string, to: string) => inputOf(`Rittijd van ${from} naar ${to}, in minuten`);
// The form of the stops: what the route knows and misses, and what just
// happened to a stop, said politely.
const stopsForm = () => document.querySelector('form[aria-label="Haltes"]');
const facts = () => stopsForm()?.querySelector(".text")?.textContent;
const status = () => stopsForm()?.querySelector("[role=status]")?.textContent;
const formError = () => texts(".form__error").filter(Boolean).join(" ");
// The kind of what a form says above its buttons, of the form that says it.
const formErrorKind = () => [...document.querySelectorAll(".form__error")].find((said) => said.textContent)?.className;
const fieldErrors = () => texts(".field__error").filter(Boolean);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// Adds a stop as a visitor does: types its name, picks a place, adds.
function addStop(name: string, place?: string) {
  type(inputOf("Halte toevoegen"), name);
  if (place) pickPlace(place);
  named("Halte toevoegen").closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

function pickPlace(place: string) {
  const option = [...document.querySelectorAll<HTMLLabelElement>(".select__option label")].find((label) => label.textContent === place);
  const radio = option ? document.getElementById(option.htmlFor) : null;
  if (!(radio instanceof HTMLInputElement)) throw new Error(`No place ${place}`);
  radio.click();
}

// The main action of the page, after the content.
const save = () => named("Route bewaren").click();
// The colours of the line, as a visitor picks and reads them.
const colourLabels = () => [
  ...([...document.querySelectorAll("fieldset")].find((set) => set.querySelector("legend")?.textContent === t("network.colour"))?.querySelectorAll("label") ?? []),
];
const pickColour = (name: string) => colourLabels().find((label) => label.textContent === name)?.click();
const colourChosen = () => colourLabels().find((label) => (document.getElementById(label.htmlFor) as HTMLInputElement | null)?.checked)?.textContent;
// The badge of the line of a route that is edited.
const badge = () => document.querySelector<HTMLElement>("main .line-badge");

describe("a new route", () => {
  it("asks the line, bus or tram for a new number, its colour and the first stop", async () => {
    await openNew();

    expect(document.title).toBe("Turfer · nieuwe route");
    expect(document.querySelector("h1")?.textContent).toBe("Nieuwe route");
    expect(named("Terug").getAttribute("href")).toBe("/app/routes");
    expect(document.querySelector(".route-stops")).toBeNull();
    // An empty part of a card is one soft line, as on the other screens.
    expect(document.querySelector("main .text--soft")?.textContent).toBe("Nog geen haltes. Voeg de eerste halte toe.");
    expect(facts()).toBe("");
    // One main action: keeping the route. Adding a stop is a step on the way.
    expect([...document.querySelectorAll(".button--primary")].map((button) => button.textContent)).toEqual(["Route bewaren"]);
    // As the ride form: Annuleren beside it, back to where the maker came from.
    expect(texts(".page-action .button-row > *")).toEqual(["Route bewaren", "Annuleren"]);
    expect(named("Annuleren").getAttribute("href")).toBe("/app/routes");

    type(inputOf("Lijn"), "71");
    expect(document.querySelector("main")?.textContent).toContain("Deze lijn is nieuw: kies of het een bus of een tram is.");
    type(inputOf("Lijn"), "3");
    expect(document.querySelector("main")?.textContent).not.toContain("Deze lijn is nieuw");
  });

  it("makes the line, a new stop, the route and its segment once, in that order", async () => {
    const { api, went } = await openNew();

    type(inputOf("Lijn"), "71");
    addStop("Teststad Station");
    addStop("Teststad Brug");
    expect(ladder()).toEqual(["Teststad Station", "Teststad Brug"]);
    type(distanceOf("Teststad Station", "Teststad Brug"), "0,8");
    type(durationOf("Teststad Station", "Teststad Brug"), "2");
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(toast()?.textContent).toContain("Route bewaard");
    const [line, stop, made] = [api.state.lines.at(-1)!, api.state.stops.at(-1)!, api.state.routes.at(-1)!];
    expect(api.writes()).toEqual([
      `PUT /v1/lines/${line.id}`,
      `PUT /v1/stops/${stop.id}`,
      `PUT /v1/routes/${made.id}`,
      `PUT /v1/segments/${stops.station.id}/${stop.id}`,
    ]);
    expect(line).toMatchObject({ public_number: "71", mode: "bus" });
    expect(stop).toMatchObject({ name: "Teststad Brug", municipality: null });
    expect(made).toMatchObject({ line_id: line.id, stop_ids: [stops.station.id, stop.id] });
    expect(api.state.segments.at(-1)).toMatchObject({ distance_m: 800, duration_s: 120 });
  });

  // Review of #77: a pasted line or stop may carry marks nobody sees, which
  // the server refuses. The route maker sends what the field shows.
  it("makes the line and a new stop without the characters nobody sees", async () => {
    const { api, went } = await openNew();

    type(inputOf("Lijn"), "\u206871\u2069");
    addStop("Teststad Station");
    addStop("\u2068Teststad\u202eBrug\u0007");
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.lines.at(-1)).toMatchObject({ public_number: "71", mode: "bus" });
    expect(api.state.stops.at(-1)).toMatchObject({ name: "Teststad Brug", municipality: null });
    // The ladder showed the name as it is kept.
    expect(ladder()).toEqual(["Teststad Station", "Teststad Brug"]);
  });

  it("takes a stop picked from the list by its id, also when another stop has its name", async () => {
    const twin = stopOf(4, "Teststad Station", "Voorbeeldgem");
    const { api } = await openNew({ stops: [...network.stops, twin] });

    type(inputOf("Lijn"), "3");
    type(inputOf("Halte toevoegen"), "Teststad Station");
    named("Halte toevoegen").closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    // Typed, the name fits two stops: never the first one.
    expect(fieldErrors()).toEqual(["Deze naam past bij meer dan één halte. Kies de halte in de lijst."]);
    expect(ladder()).toEqual([]);

    const option = [...document.querySelectorAll<HTMLElement>("[role=option]")].find((candidate) => candidate.textContent?.includes("Voorbeeldgem"));
    option?.click();
    named("Halte toevoegen").closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    addStop("Teststad Markt");
    save();

    await vi.waitFor(() => expect(api.state.routes).toHaveLength(1));
    expect(api.state.routes[0]?.stop_ids).toEqual([twin.id, stops.market.id]);
  });

  it("refuses a stop that is in the route already, and a name without a letter", async () => {
    await openNew();

    addStop("Teststad Station");
    addStop("teststad station");
    expect(fieldErrors()).toEqual(["Deze halte staat al in de route."]);
    addStop("...");
    expect(fieldErrors()).toEqual(["Een haltenaam heeft minstens één letter of cijfer."]);
    addStop("");
    expect(fieldErrors()).toEqual(["Vul de naam van de halte in."]);
    expect(ladder()).toEqual(["Teststad Station"]);
  });

  it("puts a stop at the place picked, and says what to fill in between", async () => {
    await openNew();

    addStop("Teststad Station");
    addStop("Teststad Markt");
    addStop("Voorbeeldgem Kerk", "Vooraan");
    expect(ladder()).toEqual(["Voorbeeldgem Kerk", "Teststad Station", "Teststad Markt"]);
    addStop("Teststad Brug", "Na Teststad Station");
    expect(ladder()).toEqual(["Voorbeeldgem Kerk", "Teststad Station", "Teststad Brug", "Teststad Markt"]);
    expect(status()).toBe("Teststad Brug staat nu tussen Teststad Station en Teststad Markt. Vul de afstand en de rittijd van beide stukjes in.");
    // The next stop goes after the one just added.
    addStop("Teststad Park");
    expect(ladder()).toEqual(["Voorbeeldgem Kerk", "Teststad Station", "Teststad Brug", "Teststad Park", "Teststad Markt"]);
  });

  it("fills a segment in only from what was typed before on the same pair of stops", async () => {
    await openNew();

    addStop("Teststad Station");
    addStop("Teststad Markt");
    addStop("Teststad Brug");
    expect([distanceOf("Teststad Station", "Teststad Markt").value, durationOf("Teststad Station", "Teststad Markt").value]).toEqual(["0,8", "2"]);
    expect([distanceOf("Teststad Markt", "Teststad Brug").value, durationOf("Teststad Markt", "Teststad Brug").value]).toEqual(["", ""]);
    expect(facts()).toBe("3 haltes · nog 1 stukje zonder afstand · nog 1 stukje zonder rittijd");
    type(distanceOf("Teststad Markt", "Teststad Brug"), "1,5");
    type(durationOf("Teststad Markt", "Teststad Brug"), "0");
    expect(facts()).toBe("3 haltes · 2,3 km · 2 min");
  });

  it("says which other lines run a segment", async () => {
    await openNew({ routes: [routeOf(2, lines.seventy.id, [stops.market.id, stops.station.id])] });

    addStop("Teststad Station");
    addStop("Teststad Markt");

    expect(document.querySelector(".segment-fields__note")?.textContent).toBe("Ook op lijn 70a");
  });

  it("sends nothing while a segment holds what is no distance or duration", async () => {
    const { api } = await openNew();

    type(inputOf("Lijn"), "3");
    addStop("Teststad Station");
    addStop("Teststad Brug");
    type(distanceOf("Teststad Station", "Teststad Brug"), "veel");
    save();
    await settle();

    expect(fieldErrors()).toEqual(["Vul een afstand in kilometer in, zoals 0,6: hoogstens 200 km."]);
    expect(formError()).toBe("Kijk de velden na.");
    expect(api.writes()).toEqual([]);
  });

  // As in the ride form: one who checks the fields starts where the first
  // fault is, in the order of the page, here across both cards.
  it("puts the keyboard on the first wrong field, in the order of the page", async () => {
    await openNew();

    addStop("Teststad Station");
    addStop("Teststad Brug");
    type(distanceOf("Teststad Station", "Teststad Brug"), "veel");
    type(inputOf("Halte toevoegen"), "Teststad Kerk");
    save();
    await settle();
    expect(formError()).toBe(t("form.check"));
    expect(document.activeElement).toBe(inputOf("Lijn"));

    type(inputOf("Lijn"), "3");
    save();
    await settle();
    expect(document.activeElement).toBe(inputOf("Halte toevoegen"));

    type(inputOf("Halte toevoegen"), "");
    save();
    await settle();
    expect(document.activeElement).toBe(distanceOf("Teststad Station", "Teststad Brug"));
  });

  // The heading of the screen while it reads, and when it cannot load: never
  // the title of the browser tab, never the words of the ring.
  it("has its own heading while it loads, and when it cannot load", async () => {
    const api = playedApi({ today, ...network, routes: [structuredClone(route)] });
    let release: (() => void) | undefined;
    api.hooks.wait = (request) => (request.url.startsWith("/v1/changes") ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    api.hooks.after = (request) => (request.url.startsWith("/v1/changes") ? { status: 500, body: { code: "internal_error" } } : undefined);
    const { app } = appAround(api, { search: `?id=${route.id}` });
    const shown = showRouteEdit(app, still);
    await vi.waitFor(() => expect(release).toBeDefined());
    expect(document.querySelector("h1")?.textContent).toBe(t("routeForm.headingOpen"));
    release?.();
    await shown;

    expect(document.querySelector("h1")?.textContent).toBe(t("routeForm.headingOpen"));
    expect(document.querySelector("main")?.textContent).toContain(t("routes.unreachable"));
  });

  it("asks a line and a stop before it sends anything", async () => {
    const { api } = await openNew();

    save();
    await settle();
    expect(fieldErrors()).toEqual(["Vul eerst de lijn in, bijvoorbeeld 70a."]);
    type(inputOf("Lijn"), "3");
    save();
    await settle();
    expect(formError()).toBe("Een route heeft minstens één halte.");
    expect(api.writes()).toEqual([]);
  });

  it("asks bus or tram where both carry the number, and refuses two lines of one number and one kind", async () => {
    const bus70 = { ...lines.three, id: playedId(17), public_number: "70a", mode: "bus" as const };
    const { api } = await openNew({ lines: [...network.lines, bus70] });

    type(inputOf("Lijn"), "70a");
    expect(document.querySelector("main")?.textContent).toContain("Je hebt een bus en een tram met dit nummer: kies voor welke deze route is.");
    addStop("Teststad Station");
    save();
    await vi.waitFor(() => expect(api.state.routes).toHaveLength(1));
    // Bus, the first answer, unless tram is picked.
    expect(api.state.routes[0]?.line_id).toBe(bus70.id);

    document.body.replaceChildren();
    const twin = { ...bus70, id: playedId(18) };
    const second = await openNew({ lines: [...network.lines, bus70, twin] });
    type(inputOf("Lijn"), "70a");
    const bus = [...document.querySelectorAll<HTMLLabelElement>("fieldset label")].find((label) => label.textContent === "Bus");
    bus?.click();
    addStop("Teststad Station");
    save();
    await settle();
    expect(fieldErrors()).toEqual(["Je hebt twee lijnen 70a van dezelfde soort. Een nieuwe route kan op geen van beide: kies eerst welke lijn je wilt houden."]);
    expect(second.api.writes()).toEqual([]);
  });

  it("gives its colour to the line, once", async () => {
    const { api } = await openNew();

    type(inputOf("Lijn"), "3");
    const red = [...document.querySelectorAll<HTMLLabelElement>("fieldset label")].find((label) => label.textContent === "Rood");
    red?.click();
    addStop("Teststad Station");
    save();

    await vi.waitFor(() => expect(api.state.routes).toHaveLength(1));
    expect(api.writes().filter((write) => write.includes("line-colors"))).toEqual([`PUT /v1/line-colors/${lines.three.id}`]);
  });
});

describe("a route that is edited", () => {
  it("opens with its line, its stops and the segments between them", async () => {
    await openEdit();

    expect(document.querySelector("h1")?.textContent).toBe("Route van lijn 3");
    expect(document.title).toBe("Turfer · route bewerken");
    // A route stays on its line: no field for it.
    expect(() => inputOf("Lijn")).toThrow();
    expect(document.querySelector("main")?.textContent).toContain("Een route blijft op haar lijn.");
    expect(ladder()).toEqual(["Teststad Station", "Teststad Markt", "Voorbeeldgem Kerk"]);
    expect([distanceOf("Teststad Station", "Teststad Markt").value, durationOf("Teststad Markt", "Voorbeeldgem Kerk").value]).toEqual(["0,8", "0"]);
    expect(facts()).toBe("3 haltes · 2 km · 2 min");
  });

  it("moves a stop up and down, and keeps the keyboard on the stop that moved", async () => {
    await openEdit();

    expect((named("Teststad Station omhoog") as HTMLButtonElement).disabled).toBe(true);
    expect((named("Voorbeeldgem Kerk omlaag") as HTMLButtonElement).disabled).toBe(true);
    named("Voorbeeldgem Kerk omhoog").click();

    expect(ladder()).toEqual(["Teststad Station", "Voorbeeldgem Kerk", "Teststad Markt"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Voorbeeldgem Kerk omhoog");
    expect(status()).toBe("Voorbeeldgem Kerk staat nu op plaats 2 van 3.");
    named("Voorbeeldgem Kerk omhoog").click();
    // At the top, the keyboard goes to the other way.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Voorbeeldgem Kerk omlaag");
  });

  // As on every list after Wis (H1 of the UI review of 3.9a, keepingFocus):
  // the same action of the stop that took its place, else of the stop
  // before, and with no stop left the heading of the stops.
  it("puts the keyboard on Haal weg of the stop that took the place, else the one before, else the heading of the stops", async () => {
    await openEdit();

    named("Teststad Markt uit de route halen").click();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Voorbeeldgem Kerk uit de route halen");
    named("Voorbeeldgem Kerk uit de route halen").click();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Teststad Station uit de route halen");
    named("Teststad Station uit de route halen").click();
    expect(document.activeElement?.tagName).toMatch(/^H[23]$/);
    expect(document.activeElement?.textContent).toBe(t("routeForm.stops"));
  });

  it("leaves the segment between two stops that come together empty, and says so", async () => {
    await openEdit();

    named("Teststad Markt uit de route halen").click();

    expect(ladder()).toEqual(["Teststad Station", "Voorbeeldgem Kerk"]);
    // No sum or difference of the two segments: nobody typed this one.
    expect([distanceOf("Teststad Station", "Voorbeeldgem Kerk").value, durationOf("Teststad Station", "Voorbeeldgem Kerk").value]).toEqual(["", ""]);
    expect(status()).toBe("Teststad Station en Voorbeeldgem Kerk staan nu na elkaar. Vul de afstand en de rittijd van dat stukje in.");
    expect(facts()).toBe("2 haltes · nog 1 stukje zonder afstand · nog 1 stukje zonder rittijd");
  });

  it("writes the route on the version it saw, and only the segments that changed", async () => {
    const { api, went } = await openEdit();

    named("Voorbeeldgem Kerk omhoog").click();
    type(distanceOf("Teststad Station", "Voorbeeldgem Kerk"), "2");
    type(durationOf("Teststad Station", "Voorbeeldgem Kerk"), "5");
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.writes()).toEqual([`PUT /v1/routes/${route.id}`, `PUT /v1/segments/${stops.station.id}/${stops.church.id}`]);
    expect(api.calls.find((call) => call.url === `/v1/routes/${route.id}`)?.body).toEqual({
      line_id: lines.three.id,
      stop_ids: [stops.station.id, stops.church.id, stops.market.id],
      base_version: route.version,
    });
    // The pair Kerk and Markt keeps what it had: nobody changed it.
    expect(api.state.segments).toHaveLength(3);
  });

  it("wipes a segment whose fields were both emptied, on the version it saw", async () => {
    const { api } = await openEdit();
    const [a, b] = [segments[1]!.stop_a_id, segments[1]!.stop_b_id];

    type(distanceOf("Teststad Markt", "Voorbeeldgem Kerk"), "");
    type(durationOf("Teststad Markt", "Voorbeeldgem Kerk"), "");
    save();

    // The route itself stays as it was, so it is not written.
    await vi.waitFor(() => expect(api.writes()).toEqual([`DELETE /v1/segments/${a}/${b}?base_version=400`]));
  });

  it("writes a segment that was wiped on the version of its tombstone", async () => {
    const wiped = { ...segmentOf(stops.station.id, stops.church.id, 900, 60, 410), deleted: true };
    const { api, went } = await openEdit({ segments: [...structuredClone(segments), wiped] });

    named("Teststad Markt uit de route halen").click();
    type(distanceOf("Teststad Station", "Voorbeeldgem Kerk"), "2");
    type(durationOf("Teststad Station", "Voorbeeldgem Kerk"), "5");
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.calls.find((call) => call.url.startsWith("/v1/segments"))?.body).toEqual({ distance_m: 2000, duration_s: 300, base_version: 410 });
  });

  it("shows the screen that is not found for a route that does not exist", async () => {
    const api = playedApi({ today, ...network });
    const { app } = appAround(api, { search: `?id=${playedId(999)}` });
    await showRouteEdit(app, still);

    expect(document.querySelector("h1")?.textContent).toBe("Niet gevonden");
    // As on every screen: the way to the rides and sign-out (CodeRabbit on #108).
    expect(document.querySelector("header .account-link")?.textContent).toBe("Mijn ritten");
    expect([...document.querySelectorAll("header .menu__panel button")].map((button) => button.textContent)).toEqual(["Afmelden"]);
  });
});

describe("keeping a route", () => {
  // A line this form made on a try that failed, wiped since under the routes
  // (step 3.9): the next try makes a new one, with an id of its own, instead
  // of a conflict on every try.
  it("makes a new line when the one an earlier try made is wiped since", async () => {
    const { api, went } = await openNew();
    type(inputOf("Lijn"), "71");
    addStop("Teststad Station");
    addStop("Teststad Markt");
    api.hooks.before = (request) => (request.url.startsWith("/v1/routes/") ? { status: 400, body: { code: "validation_failed" } } : undefined);
    save();
    await vi.waitFor(() => expect(formError()).toBeTruthy());
    delete api.hooks.before;
    const made = api.state.lines.find((line) => line.public_number === "71")!;
    Object.assign(made, { deleted: true, version: 950 });

    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(new Set(api.writes().filter((write) => write.startsWith("PUT /v1/lines/")))).toHaveProperty("size", 2);
    expect(api.state.routes[0]?.line_id).not.toBe(made.id);
  });

  it("makes nothing twice when an answer got lost after the server wrote, and reads first", async () => {
    const { api, went } = await openNew();
    type(inputOf("Lijn"), "71");
    addStop("Teststad Brug");
    addStop("Teststad Station");
    type(distanceOf("Teststad Brug", "Teststad Station"), "0,5");
    // The server makes the route, and its answer never comes.
    api.hooks.after = (request) => (request.url.startsWith("/v1/routes") ? "offline" : undefined);
    save();
    await vi.waitFor(() => expect(formError()).toContain("Het is niet zeker of de route bewaard is: er kwam geen antwoord."));
    delete api.hooks.after;
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect([api.state.lines, api.state.stops, api.state.routes].map((rows) => rows.length)).toEqual([3, 4, 1]);
    const asked = api.calls.map((call) => `${call.method} ${call.url.split("?")[0] ?? ""}`);
    expect(asked.filter((call) => call.startsWith("GET /v1/changes"))).toHaveLength(2);
    const routeWrites = api.writes().filter((write) => write.startsWith("PUT /v1/routes"));
    // The read showed the route as it was sent: it is not written again.
    expect(routeWrites).toHaveLength(1);
  });

  it("writes nothing for a segment of seconds that are no whole minute, while it is not changed", async () => {
    const { api, went } = await openEdit({ segments: [segmentOf(stops.station.id, stops.market.id, 800, 90), segments[1]!] });

    expect(durationOf("Teststad Station", "Teststad Markt").value).toBe("2");
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    // Nothing changed: neither the segment nor the route is written.
    expect(api.writes()).toEqual([]);
    expect(api.state.segments[0]?.duration_s).toBe(90);
  });

  // A try that failed half way wrote some rows: the next one builds on what
  // the server answered, not on what the screen opened with (review of
  // Codex on turfer#58).
  it("builds the next try on what the first one wrote before it failed", async () => {
    const { api, went } = await openEdit();
    const marketChurch = `/v1/segments/${stops.market.id}/${stops.church.id}`;
    api.hooks.before = (request) => (request.url === marketChurch ? { status: 500, body: { code: "internal_error" } } : undefined);
    type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
    type(distanceOf("Teststad Markt", "Voorbeeldgem Kerk"), "1,3");
    save();
    await vi.waitFor(() => expect(formError()).toContain("De route is bewaard, maar het is niet zeker of al haar stukjes bewaard zijn"));
    expect(api.state.segments[0]?.distance_m).toBe(900);
    delete api.hooks.before;

    // Back to what it was, and a stop moved: both on the versions the first
    // try got back.
    type(distanceOf("Teststad Station", "Teststad Markt"), "0,8");
    named("Voorbeeldgem Kerk omhoog").click();
    named("Voorbeeldgem Kerk omlaag").click();
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.segments.map((segment) => segment.distance_m)).toEqual([800, 1300]);
    expect(api.state.routes[0]?.stop_ids).toEqual(route.stop_ids);
  });

  it("writes the route again on the version its first try got back", async () => {
    const { api, went } = await openEdit();
    api.hooks.before = (request) => (request.url.startsWith("/v1/segments") ? { status: 500, body: { code: "internal_error" } } : undefined);
    named("Voorbeeldgem Kerk omhoog").click();
    type(distanceOf("Teststad Station", "Voorbeeldgem Kerk"), "2");
    save();
    await vi.waitFor(() => expect(formError()).toContain("De route is bewaard, maar het is niet zeker of al haar stukjes bewaard zijn"));
    delete api.hooks.before;

    named("Voorbeeldgem Kerk omhoog").click();
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.routes[0]?.stop_ids).toEqual([stops.church.id, stops.station.id, stops.market.id]);
  });

  // A write whose answer got lost may have come through: the next try reads
  // first, and builds on what the server has (second review of Codex on
  // turfer#58).
  it("builds the next try on a segment whose answer got lost", async () => {
    const { api, went } = await openEdit();
    const stationMarket = `/v1/segments/${stops.station.id}/${stops.market.id}`;
    api.hooks.after = (request) => (request.url === stationMarket ? "offline" : undefined);
    type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
    save();
    await vi.waitFor(() => expect(formError()).toContain("De route is bewaard, maar het is niet zeker of al haar stukjes bewaard zijn"));
    expect(api.state.segments[0]?.distance_m).toBe(900);
    delete api.hooks.after;

    type(distanceOf("Teststad Station", "Teststad Markt"), "0,8");
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.segments[0]?.distance_m).toBe(800);
  });

  // Without a read, nobody knows whether that write came through: the try
  // stops, and the next one looks again (fourth review of Codex on turfer#58).
  it("sends nothing on a try whose read fails after a write whose answer got lost, and looks again on the next", async () => {
    const { api, went } = await openEdit();
    const stationMarket = `/v1/segments/${stops.station.id}/${stops.market.id}`;
    api.hooks.after = (request) => (request.url === stationMarket ? "offline" : undefined);
    type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
    save();
    await vi.waitFor(() => expect(formError()).toContain("De route is bewaard, maar het is niet zeker of al haar stukjes bewaard zijn"));
    delete api.hooks.after;
    const written = api.writes().length;

    type(distanceOf("Teststad Station", "Teststad Markt"), "0,8");
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    document.querySelector(".form__error")?.replaceChildren();
    save();
    await vi.waitFor(() => expect(formError()).toContain("De route is bewaard, maar het is niet zeker of al haar stukjes bewaard zijn"));
    expect(api.writes()).toHaveLength(written);
    delete api.hooks.before;

    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.segments[0]?.distance_m).toBe(800);
  });

  // The same, after the stops were changed since: the route that is kept is
  // the one of the try before, not the one on show. A try that cannot read
  // sends nothing, so it must not say that the route is kept (review of the
  // pull request): someone who leaves on those words loses the change.
  it("does not say that the route is kept when its stops changed since and it cannot read", async () => {
    const { api, went } = await openEdit();
    const stationMarket = `/v1/segments/${stops.station.id}/${stops.market.id}`;
    api.hooks.after = (request) => (request.url === stationMarket ? "offline" : undefined);
    type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
    save();
    await vi.waitFor(() => expect(formError()).toContain("De route is bewaard, maar het is niet zeker of al haar stukjes bewaard zijn"));
    delete api.hooks.after;
    const written = api.writes().length;

    named("Voorbeeldgem Kerk omhoog").click();
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    document.querySelector(".form__error")?.replaceChildren();
    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.notSaved")));
    expect(formError()).not.toContain("De route is bewaard");
    expect(api.writes()).toHaveLength(written);
    delete api.hooks.before;

    // Once it can read, the route as it is on show is kept.
    save();
    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.routes[0]?.stop_ids).toEqual([stops.station.id, stops.church.id, stops.market.id]);
  });

  // The same within one try. Only the main action is off while a route is
  // on its way: the stops, the line and bus or tram stay open. The route
  // that is kept is the one of the click; what the visitor did to the form
  // since was never sent. Compared with the click itself, the screen said
  // "the route is kept" of a form that had moved on (review of the pull
  // request), and someone who left on those words lost the change.
  describe("while a segment is on its way", () => {
    // A segment that waits, and then fails without an answer or is refused.
    function held(api: Awaited<ReturnType<typeof openEdit>>["api"], answer: "offline" | { status: number; body: { code: string } } = "offline") {
      const waiting: (() => void)[] = [];
      api.hooks.wait = (request) => (request.url.startsWith("/v1/segments") ? new Promise<void>((resolve) => waiting.push(resolve)) : undefined);
      return {
        waits: () => vi.waitFor(() => expect(waiting).toHaveLength(1)),
        fail: () => {
          delete api.hooks.wait;
          api.hooks.before = (request) => (request.url.startsWith("/v1/segments") ? answer : undefined);
          waiting[0]?.();
        },
      };
    }
    const said = () => vi.waitFor(() => expect(formError()).not.toBe(""));

    it.each([
      ["a stop is moved", () => named("Voorbeeldgem Kerk omhoog").click()],
      ["a stop is added", () => addStop("Teststad Brug")],
      ["a stop is taken out", () => named("Voorbeeldgem Kerk uit de route halen").click()],
    ])("does not say that the route is kept when %s meanwhile and the segment fails", async (_name, change) => {
      const { api, went } = await openEdit();
      const segment = held(api);
      type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
      save();
      await segment.waits();
      change();
      segment.fail();
      await said();

      expect(formError()).toBe(t("routeForm.error.notSaved"));
      expect(formError()).not.toContain("De route is bewaard");
      expect(went).toEqual([]);
    });

    it("does not say so for a refusal either, when a stop is moved meanwhile", async () => {
      const { api } = await openEdit({ settings: { own_segments: 2 } });
      const segment = held(api, { status: 409, body: { code: "segment_limit_reached" } });
      type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
      save();
      await segment.waits();
      named("Voorbeeldgem Kerk omhoog").click();
      segment.fail();
      await said();

      expect(formError()).toBe(t("routeForm.error.segmentLimit"));
      expect(formError()).not.toContain("De route is bewaard");
    });

    it.each([
      ["another line is typed", () => type(inputOf("Lijn"), "72")],
      ["tram is chosen for bus", () => [...document.querySelectorAll<HTMLLabelElement>("fieldset label")].find((label) => label.textContent === "Tram")?.click()],
    ])("does not say that a new route is kept when %s meanwhile and the segment fails", async (_name, change) => {
      const { api } = await openNew({ segments: [] });
      type(inputOf("Lijn"), "71");
      addStop("Teststad Station");
      addStop("Teststad Markt");
      type(distanceOf("Teststad Station", "Teststad Markt"), "1");
      const segment = held(api);
      save();
      await segment.waits();
      expect(api.state.routes).toHaveLength(1);
      change();
      segment.fail();
      await said();

      expect(formError()).toBe(t("routeForm.error.notSaved"));
      expect(formError()).not.toContain("De route is bewaard");
    });

    // A space typed around the number of the line is no other line.
    it("says that a new route is kept when nothing but a space stands around the number of its line", async () => {
      const { api } = await openNew({ segments: [] });
      type(inputOf("Lijn"), " 71 ");
      addStop("Teststad Station");
      addStop("Teststad Markt");
      type(distanceOf("Teststad Station", "Teststad Markt"), "1");
      const segment = held(api);
      save();
      await segment.waits();
      segment.fail();
      await said();

      expect(formError()).toBe(t("routeForm.error.keptUnknown"));
      expect(formErrorKind()).toBe("form__error form__error--warning");
    });

    // What was changed and put back is the route of the click again, and a
    // field of a segment is no part of the route.
    it("says that the route is kept when the form shows the route of the click again", async () => {
      const { api } = await openEdit();
      const segment = held(api);
      type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
      save();
      await segment.waits();
      named("Voorbeeldgem Kerk omhoog").click();
      named("Voorbeeldgem Kerk omlaag").click();
      type(durationOf("Teststad Markt", "Voorbeeldgem Kerk"), "7");
      segment.fail();
      await said();

      expect(formError()).toBe(t("routeForm.error.keptUnknown"));
    });
  });

  // A route whose stops stay as they were is not written again, so the
  // server never gets to say that another device changed or wiped it. A try
  // after a failure reads first: what it reads then is what the screen knows.
  // Where the route the server has is no longer the one this screen holds,
  // the try stops as the server would have stopped it, with the words of a
  // conflict, and sends nothing. It said "the route is kept" before, of a
  // route that was wiped or had other stops (review of the pull request).
  describe("a route that another device changed between two tries", () => {
    const failing = (api: Awaited<ReturnType<typeof openEdit>>["api"]) => {
      api.hooks.before = (request) => (request.url.startsWith("/v1/segments") ? { status: 500, body: { code: "internal_error" } } : undefined);
    };
    const conflict = "De route is niet bewaard: ze, een van haar stukjes of de kleur van de lijn is intussen op een ander toestel gewijzigd. Ga terug naar je routes en open ze opnieuw.";
    // The first try keeps nothing of the segment, and says that the route is
    // kept: it is, as far as the screen knows.
    async function failedOnce() {
      const opened = await openEdit();
      failing(opened.api);
      type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
      save();
      await vi.waitFor(() => expect(formError()).toContain("De route is bewaard, maar het is niet zeker of al haar stukjes bewaard zijn"));
      document.querySelector(".form__error")?.replaceChildren();
      return opened;
    }

    it.each([
      ["wiped the route", { deleted: true, version: 990 }],
      ["gave the route other stops", { stop_ids: [stops.station.id, stops.market.id], version: 990 }],
    ])("says so, and sends nothing, when it %s and the segment fails again", async (_name, change) => {
      const { api, went } = await failedOnce();
      Object.assign(api.state.routes[0]!, change);
      const written = api.writes().length;
      save();

      await vi.waitFor(() => expect(formError()).toBe(conflict));
      expect(api.writes()).toHaveLength(written);
      expect(went).toEqual([]);
      expect((named("Route bewaren") as HTMLButtonElement).disabled).toBe(false);
    });

    // Also when the segment would be kept this time: "route kept", and then
    // a list without the route, or with other stops, is no better.
    it.each([
      ["wiped the route", { deleted: true, version: 990 }],
      ["gave the route other stops", { stop_ids: [stops.station.id, stops.market.id], version: 990 }],
    ])("says so, and sends nothing, when it %s and the segment would be kept now", async (_name, change) => {
      const { api, went } = await failedOnce();
      delete api.hooks.before;
      Object.assign(api.state.routes[0]!, change);
      const written = api.writes().length;
      save();

      await vi.waitFor(() => expect(formError()).toBe(conflict));
      expect(api.writes()).toHaveLength(written);
      expect(went).toEqual([]);
      expect(toast()).toBeNull();
    });

    // The same stops on a newer version are the route this screen holds:
    // nothing of it was changed, so the try goes on and writes no route.
    it("goes on when the other device wrote the same stops again", async () => {
      const { api, went } = await failedOnce();
      delete api.hooks.before;
      Object.assign(api.state.routes[0]!, { version: 990 });
      save();

      await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
      expect(api.writes().filter((write) => write.startsWith("PUT /v1/routes"))).toEqual([]);
      expect(api.state.segments[0]?.distance_m).toBe(900);
    });

    // A try that cannot read knows nothing new: it goes on with what it had.
    it("goes on with what it knew when it cannot read", async () => {
      const { api } = await failedOnce();
      Object.assign(api.state.routes[0]!, { deleted: true, version: 990 });
      api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : request.url.startsWith("/v1/segments") ? { status: 409, body: { code: "segment_limit_reached" } } : undefined);
      save();

      await vi.waitFor(() => expect(formError()).not.toBe(""));
      // The first try's segment got no answer, so without a read this one
      // sends nothing and still does not know.
      expect(formError()).toBe(t("routeForm.error.keptUnknown"));
    });
  });

  // A write without an answer that never came through is no reason to take
  // what another device wrote meanwhile: only a row that holds what this
  // screen sent is its own (fifth review of Codex on turfer#58).
  it("keeps a conflict when a write that never arrived meets a change from another device", async () => {
    const { api } = await openEdit();
    api.hooks.before = (request) => (request.url.startsWith("/v1/routes") ? "offline" : undefined);
    named("Voorbeeldgem Kerk omhoog").click();
    save();
    await vi.waitFor(() => expect(formError()).toContain("Het is niet zeker of de route bewaard is: er kwam geen antwoord."));
    delete api.hooks.before;
    Object.assign(api.state.routes[0]!, { stop_ids: [stops.market.id, stops.station.id], version: 990 });

    save();

    await vi.waitFor(() => expect(formError()).toContain("intussen op een ander toestel gewijzigd"));
    expect(api.state.routes[0]?.stop_ids).toEqual([stops.market.id, stops.station.id]);
  });

  it("keeps a conflict for a segment whose write never arrived and that another device changed", async () => {
    const { api } = await openEdit();
    const stationMarket = `/v1/segments/${stops.station.id}/${stops.market.id}`;
    api.hooks.before = (request) => (request.url === stationMarket ? "offline" : undefined);
    type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
    save();
    await vi.waitFor(() => expect(formError()).toContain("De route is bewaard, maar het is niet zeker of al haar stukjes bewaard zijn"));
    delete api.hooks.before;
    Object.assign(api.state.segments[0]!, { distance_m: 950, version: 990 });

    save();

    await vi.waitFor(() => expect(formError()).toContain("intussen op een ander toestel gewijzigd"));
    expect(api.state.segments[0]?.distance_m).toBe(950);
  });

  it("builds the next try on a route whose answer got lost", async () => {
    const { api, went } = await openEdit();
    api.hooks.after = (request) => (request.url.startsWith("/v1/routes") ? "offline" : undefined);
    named("Voorbeeldgem Kerk omhoog").click();
    type(distanceOf("Teststad Station", "Voorbeeldgem Kerk"), "2");
    save();
    await vi.waitFor(() => expect(formError()).toContain("Het is niet zeker of de route bewaard is"));
    expect(formError()).not.toContain("niet bewaard");
    delete api.hooks.after;

    named("Voorbeeldgem Kerk omhoog").click();
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.routes[0]?.stop_ids).toEqual([stops.church.id, stops.station.id, stops.market.id]);
  });

  it("asks again which line is meant when another line of the number came in between two tries", async () => {
    const bus71 = { ...lines.three, id: playedId(17), public_number: "71" };
    const { api } = await openNew({ lines: [...network.lines, bus71] });
    type(inputOf("Lijn"), "71");
    addStop("Teststad Station");
    api.hooks.before = (request) => (request.url.startsWith("/v1/routes") ? { status: 500, body: { code: "internal_error" } } : undefined);
    save();
    await vi.waitFor(() => expect(formError()).toContain("Het is niet zeker of de route bewaard is"));
    delete api.hooks.before;
    // Another device adds a second bus 71.
    api.state.lines.push({ ...bus71, id: playedId(18), version: 990 });

    save();

    await vi.waitFor(() => expect(fieldErrors()).toContain("Je hebt twee lijnen 71 van dezelfde soort. Een nieuwe route kan op geen van beide: kies eerst welke lijn je wilt houden."));
    expect(api.state.lines).toHaveLength(4);
    expect(api.state.routes).toEqual([]);
  });

  it("asks again which stop is meant when another stop of the name came in between two tries", async () => {
    const { api } = await openNew({ segments: [] });
    type(inputOf("Lijn"), "3");
    addStop("Teststad Station");
    addStop("Markt");
    api.hooks.before = (request) => (request.url.startsWith("/v1/stops") ? { status: 500, body: { code: "internal_error" } } : undefined);
    save();
    await vi.waitFor(() => expect(formError()).toContain("De route is niet bewaard."));
    delete api.hooks.before;
    // Another device adds two stops of that name, each in its own municipality.
    api.state.stops.push(stopOf(5, "Markt", "Teststad"), stopOf(6, "Markt", "Voorbeeldgem"));
    for (const stop of api.state.stops.slice(-2)) stop.version = 990;

    save();

    await vi.waitFor(() => expect(formError()).toBe("De route is niet bewaard: Markt past nu bij meer dan één halte. Haal ze uit de route en kies de juiste in de lijst."));
    expect(api.state.stops).toHaveLength(5);
    expect(api.state.routes).toEqual([]);
  });

  // A number one tram carries needs no question; a bus of that number that
  // came in between two tries does (eighth review of Codex on turfer#58).
  it("asks bus or tram again when a line of the other kind came in between two tries", async () => {
    const { api } = await openNew({ segments: [] });
    type(inputOf("Lijn"), "70a");
    expect(document.querySelector("main")?.textContent).not.toContain("kies voor welke deze route is");
    addStop("Teststad Station");
    api.hooks.before = (request) => (request.url.startsWith("/v1/routes") ? { status: 500, body: { code: "internal_error" } } : undefined);
    save();
    await vi.waitFor(() => expect(formError()).toContain("Het is niet zeker of de route bewaard is"));
    delete api.hooks.before;
    // Another device adds a bus 70a.
    api.state.lines.push({ ...lines.seventy, id: playedId(19), mode: "bus", version: 990 });

    save();
    await vi.waitFor(() => expect(fieldErrors()).toContain("Je hebt nu een bus en een tram met nummer 70a: kies voor welke deze route is."));
    expect(api.state.routes).toEqual([]);
    [...document.querySelectorAll<HTMLLabelElement>("fieldset label")].find((label) => label.textContent === "Tram")?.click();
    save();

    await vi.waitFor(() => expect(api.state.routes).toHaveLength(1));
    expect(api.state.routes[0]?.line_id).toBe(lines.seventy.id);
  });

  // Four new stops whose names, as keys, could make two pairs look alike
  // (second review of Codex on turfer#58).
  it("keeps each pair of stops apart, whatever their names", async () => {
    const { api, went } = await openNew({ segments: [] });
    type(inputOf("Lijn"), "3");
    for (const name of ["Kerk", "New Plein", "Kerk New", "Plein"]) addStop(name);
    type(distanceOf("Kerk", "New Plein"), "1");
    type(distanceOf("Kerk New", "Plein"), "2");

    expect(distanceOf("Kerk", "New Plein").value).toBe("1");
    expect(distanceOf("Kerk New", "Plein").value).toBe("2");
    expect(facts()).toBe("4 haltes · nog 1 stukje zonder afstand · nog 3 stukjes zonder rittijd");
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.segments.map((segment) => segment.distance_m).sort()).toEqual([1000, 2000]);
  });

  // A picked colour shows on the badge of the line at once, so the visitor
  // sees the pick take. It is written only when the route is kept: leaving
  // without keeping it leaves the colour the line has.
  it("shows a picked colour on the badge of its line at once, and writes it only when the route is kept", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api, went } = await openEdit({ lineColors: [colour] });
    expect(badge()?.style.getPropertyValue("--line-colour")).toBe("#0056A4");

    [...document.querySelectorAll<HTMLLabelElement>("fieldset label")].find((label) => label.textContent === "Rood")?.click();
    expect(badge()?.style.getPropertyValue("--line-colour")).toBe("#E40521");
    expect(badge()?.style.getPropertyValue("--on-line-colour")).toBe("var(--on-signal)");
    expect(api.writes()).toEqual([]);

    save();
    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.writes()).toEqual([`PUT /v1/line-colors/${lines.three.id}`]);
    expect(api.state.lineColors[0]).toMatchObject({ color: "#E40521" });
  });

  // What the visitor did not change is not written: also not the colour of
  // the line, when another device changed it meanwhile (review of Codex on
  // turfer#58).
  it("leaves the colour of the line as it is when the visitor did not pick one", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api, went } = await openEdit({ lineColors: [colour] });
    api.hooks.before = (request) => (request.url.startsWith("/v1/routes") ? { status: 500, body: { code: "internal_error" } } : undefined);
    named("Voorbeeldgem Kerk omhoog").click();
    save();
    await vi.waitFor(() => expect(formError()).toContain("Het is niet zeker of de route bewaard is"));
    delete api.hooks.before;
    // Another device paints the line meanwhile.
    api.state.lineColors[0] = { ...colour, color: "#E40521", version: 990 };

    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.writes().filter((write) => write.includes("line-colors"))).toEqual([]);
    expect(api.state.lineColors[0]?.color).toBe("#E40521");
  });

  // A colour the visitor picked goes on the version the screen saw: what
  // another device chose meanwhile is a conflict, never overwritten (sixth
  // review of Codex on turfer#58). The screen then reads that colour and
  // shows it, as the form for a ride does; the route and what is typed stay,
  // and the next try writes no colour unless one is picked again
  // (Beslissingen 2026-12-27, choice 9). Until 3.9b every next try wrote the
  // same colour again, and met the same conflict.
  it("shows the colour another device chose after a conflict, and keeps the route on the next try without a colour", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api, went } = await openEdit({ lineColors: [colour] });
    pickColour("Rood");
    named("Voorbeeldgem Kerk omhoog").click();
    // Another device paints the line meanwhile.
    api.state.lineColors[0] = { ...colour, color: "#15882E", version: 990 };

    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.colourConflict", { line: "3" })));
    expect(colourChosen()).toBe("Groen");
    expect(badge()?.style.getPropertyValue("--line-colour")).toBe("#15882E");
    expect(went).toEqual([]);
    expect(ladder()).toEqual(["Teststad Station", "Voorbeeldgem Kerk", "Teststad Markt"]);

    save();
    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.calls.filter((call) => call.url.includes("line-colors")).map((call) => call.body)).toEqual([{ color: "#E40521", base_version: 50 }]);
    expect(api.state.lineColors[0]).toMatchObject({ color: "#15882E", version: 990 });
    expect(api.state.routes[0]?.stop_ids).toEqual([stops.station.id, stops.church.id, stops.market.id]);
  });

  it("shows the colour another device chose for a line typed for a new route, and keeps the route on the next try", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api, went } = await openNew({ lineColors: [colour] });
    type(inputOf("Lijn"), "3");
    pickColour("Rood");
    addStop("Teststad Station");
    api.state.lineColors[0] = { ...colour, color: "#15882E", version: 990 };

    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.colourConflict", { line: "3" })));
    expect(colourChosen()).toBe("Groen");
    expect(api.state.routes).toEqual([]);

    save();
    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.lineColors[0]).toMatchObject({ color: "#15882E", version: 990 });
    expect(api.state.routes).toMatchObject([{ line_id: lines.three.id, stop_ids: [stops.station.id] }]);
  });

  // The read after a conflict on the colour can bring a tram of the number
  // the visitor typed for a bus. The next save asks bus or tram, as for a
  // line that came in between two tries, and never says that two lines of
  // one kind carry it (review of CodeRabbit on turfer#105).
  it("asks bus or tram when the read after a colour conflict brought a line of the other kind", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api } = await openNew({ lineColors: [colour] });
    type(inputOf("Lijn"), "3");
    pickColour("Rood");
    addStop("Teststad Station");
    // Another device paints bus 3 and adds a tram 3.
    api.state.lineColors[0] = { ...colour, color: "#15882E", version: 990 };
    api.state.lines.push({ ...lines.three, id: playedId(19), mode: "tram", version: 991 });

    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.colourConflict", { line: "3" })));
    save();

    await vi.waitFor(() => expect(fieldErrors()).toEqual([t("routeForm.error.modeNow", { line: "3" })]));
    expect(document.querySelector("main")?.textContent).toContain(t("routeForm.modeHintBoth"));
    expect(api.state.routes).toEqual([]);
    [...document.querySelectorAll<HTMLLabelElement>("fieldset label")].find((label) => label.textContent === "Bus")?.click();
    save();

    await vi.waitFor(() => expect(api.state.routes).toHaveLength(1));
    expect(api.state.routes[0]?.line_id).toBe(lines.three.id);
  });

  // Picked again, now knowing the other colour, it goes on the version the
  // screen then read.
  it("writes a colour picked again after a conflict, on the version it then saw", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api, went } = await openEdit({ lineColors: [colour] });
    pickColour("Rood");
    api.state.lineColors[0] = { ...colour, color: "#15882E", version: 990 };
    save();
    // The route is as it was opened: kept, and only the colour is not.
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.keptColourConflict", { line: "3" })));

    pickColour("Rood");
    save();
    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));

    expect(api.calls.filter((call) => call.url.includes("line-colors")).map((call) => call.body)).toEqual([
      { color: "#E40521", base_version: 50 },
      { color: "#E40521", base_version: 990 },
    ]);
    expect(api.state.lineColors[0]?.color).toBe("#E40521");
  });

  // The colour on show after a conflict is the other device's, not one the
  // visitor picked: when that device changes it once more before the next
  // try, the route is kept and that colour stays too.
  it("writes no colour it only showed, also when the other device changes it again before the next try", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api, went } = await openEdit({ lineColors: [colour] });
    pickColour("Rood");
    api.state.lineColors[0] = { ...colour, color: "#15882E", version: 990 };
    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.keptColourConflict", { line: "3" })));

    api.state.lineColors[0] = { ...colour, color: "#8C2B87", version: 995 };
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.calls.filter((call) => call.url.includes("line-colors")).map((call) => call.body)).toEqual([{ color: "#E40521", base_version: 50 }]);
    expect(api.state.lineColors[0]).toMatchObject({ color: "#8C2B87", version: 995 });
  });

  // What is picked while the screen reads is newer than what it reads, and
  // stays: the screen then shows nothing of the other device.
  it("keeps a colour picked while it reads after a conflict", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api } = await openEdit({ lineColors: [colour] });
    pickColour("Rood");
    api.state.lineColors[0] = { ...colour, color: "#15882E", version: 990 };
    let release: (() => void) | undefined;
    api.hooks.wait = (request) => (request.url.startsWith("/v1/changes") ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    save();
    await vi.waitFor(() => expect(release).toBeDefined());

    pickColour("Paars");
    release?.();

    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.keptColourConflictUnread", { line: "3" })));
    expect(colourChosen()).toBe("Paars");
  });

  // When the read after the conflict fails, nothing on show changes, and the
  // conflict is what the screen says.
  it("says the conflict and changes nothing on show when it cannot read after a conflict on the colour", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api, went } = await openEdit({ lineColors: [colour] });
    pickColour("Rood");
    named("Voorbeeldgem Kerk omhoog").click();
    api.state.lineColors[0] = { ...colour, color: "#15882E", version: 990 };
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);

    save();

    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.colourConflictUnread", { line: "3" })));
    expect(colourChosen()).toBe("Rood");
    expect(went).toEqual([]);
  });

  it("builds the next try on a colour that the first one wrote before it failed", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api, went } = await openEdit({ lineColors: [colour] });
    const pick = (name: string) => [...document.querySelectorAll<HTMLLabelElement>("fieldset label")].find((label) => label.textContent === name)?.click();
    api.hooks.before = (request) => (request.url.startsWith("/v1/routes") ? { status: 500, body: { code: "internal_error" } } : undefined);
    pick("Rood");
    named("Voorbeeldgem Kerk omhoog").click();
    save();
    await vi.waitFor(() => expect(formError()).toContain("Het is niet zeker of de route bewaard is"));
    expect(api.state.lineColors[0]?.color).toBe("#E40521");
    delete api.hooks.before;

    pick("Groen");
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.lineColors[0]?.color).not.toBe("#E40521");
  });

  // A colour write may also come through without its answer (seventh
  // review of Codex on turfer#58).
  it("builds the next try on a colour whose answer got lost", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api, went } = await openEdit({ lineColors: [colour] });
    const pick = (name: string) => [...document.querySelectorAll<HTMLLabelElement>("fieldset label")].find((label) => label.textContent === name)?.click();
    api.hooks.after = (request) => (request.url.includes("line-colors") ? "offline" : undefined);
    pick("Rood");
    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.keptColourUnknown", { line: "3" })));
    expect(api.state.lineColors[0]?.color).toBe("#E40521");
    delete api.hooks.after;

    pick("Groen");
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.lineColors[0]?.color).not.toBe("#E40521");
  });

  it("keeps a conflict for a colour whose write never arrived and that another device changed", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api } = await openEdit({ lineColors: [colour] });
    api.hooks.before = (request) => (request.url.includes("line-colors") ? "offline" : undefined);
    [...document.querySelectorAll<HTMLLabelElement>("fieldset label")].find((label) => label.textContent === "Rood")?.click();
    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.keptColourUnknown", { line: "3" })));
    delete api.hooks.before;
    api.state.lineColors[0] = { ...colour, color: "#15882E", version: 990 };

    save();

    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.keptColourConflict", { line: "3" })));
    expect(api.state.lineColors[0]?.color).toBe("#15882E");
  });

  // Each line keeps its own colour baseline: looking again at a colour
  // written for one line leaves that of another as it was (eighth review of
  // Codex on turfer#58).
  it("keeps the colour baseline of each line apart after a colour write without an answer", async () => {
    const [three, seventy] = [
      { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false },
      { line_id: lines.seventy.id, color: "#15882E", version: 51, deleted: false },
    ];
    const { api } = await openNew({ lineColors: [three, seventy], segments: [] });
    const pick = (name: string) => [...document.querySelectorAll<HTMLLabelElement>("fieldset label")].find((label) => label.textContent === name)?.click();
    type(inputOf("Lijn"), "3");
    pick("Rood");
    addStop("Teststad Station");
    api.hooks.after = (request) => (request.url.includes("line-colors") ? "offline" : undefined);
    save();
    await vi.waitFor(() => expect(formError()).toContain("De route is niet bewaard. Controleer je verbinding"));
    delete api.hooks.after;
    type(inputOf("Lijn"), "70a");
    pick("Paars");
    // Another device paints line 70a meanwhile.
    api.state.lineColors[1] = { ...seventy, color: "#E40521", version: 990 };

    save();

    await vi.waitFor(() => expect(formError()).toContain("intussen op een ander toestel gewijzigd"));
    expect(api.state.lineColors[1]?.color).toBe("#E40521");
  });

  it("says another device changed the route, and how to go on", async () => {
    const { api } = await openEdit();
    Object.assign(api.state.routes[0]!, { stop_ids: [stops.station.id], version: 800 });

    named("Voorbeeldgem Kerk omhoog").click();
    save();

    await vi.waitFor(() =>
      expect(formError()).toBe("De route is niet bewaard: ze, een van haar stukjes of de kleur van de lijn is intussen op een ander toestel gewijzigd. Ga terug naar je routes en open ze opnieuw."),
    );
    // What was filled in stays, and the button works again.
    expect(ladder()).toEqual(["Teststad Station", "Voorbeeldgem Kerk", "Teststad Markt"]);
    expect((named("Route bewaren") as HTMLButtonElement).disabled).toBe(false);
    // A refusal wrote nothing: the next try is refused as well, and what the
    // other device wrote stays.
    document.querySelector(".form__error")?.replaceChildren();
    save();
    await vi.waitFor(() => expect(formError()).toContain("intussen op een ander toestel gewijzigd"));
    expect(api.state.routes[0]?.stop_ids).toEqual([stops.station.id]);
  });

  it("says plainly what the server refused", async () => {
    for (const [settings, expected] of [
      [{ stops_per_route: 1 }, "De route is niet bewaard: ze heeft meer haltes dan een route mag hebben."],
      [{ own_routes: 0 }, "De route is niet bewaard: je hebt het hoogste aantal routes bereikt."],
      // The route is written before its segments: it is kept by then.
      [{ own_segments: 0 }, "De route is bewaard, maar niet al haar stukjes: je hebt het hoogste aantal stukjes bereikt."],
      [{ own_stops: 3 }, "De route is niet bewaard: je hebt het hoogste aantal eigen haltes bereikt."],
    ] as const) {
      document.body.replaceChildren();
      await openNew({ settings, segments: [] });
      type(inputOf("Lijn"), "3");
      addStop("Teststad Station");
      addStop("Teststad Brug");
      type(distanceOf("Teststad Station", "Teststad Brug"), "1");
      save();
      await vi.waitFor(() => expect(formError()).toBe(expected));
    }
  });

  // The route goes first, then its segments. Once the route came through,
  // whatever stops a segment is no reason to say that the route is not kept.
  it("says that the route is kept and a segment is not, when another device changed that segment", async () => {
    const { api, went } = await openEdit();
    Object.assign(api.state.segments[0]!, { distance_m: 950, version: 990 });
    type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
    save();

    await vi.waitFor(() =>
      expect(formError()).toBe("De route is bewaard, maar niet al haar stukjes: een stukje is intussen op een ander toestel gewijzigd. Ga terug naar je routes en open ze opnieuw."),
    );
    // The route stays as it was and is not written again: kept all the same.
    expect(api.state.routes[0]?.version).toBe(route.version);
    expect(api.state.segments[0]?.distance_m).toBe(950);
    expect(went).toEqual([]);
  });

  it("says that the route is kept and a segment is not, when the session went in between", async () => {
    const { api, went } = await openEdit();
    api.hooks.after = (request) => {
      if (request.url.startsWith("/v1/routes")) api.state.signedIn = false;
      return undefined;
    };
    named("Voorbeeldgem Kerk omhoog").click();
    type(distanceOf("Teststad Station", "Voorbeeldgem Kerk"), "0,9");
    save();

    await vi.waitFor(() => expect(formError()).toBe("De route is bewaard, maar niet al haar stukjes: je bent niet meer aangemeld. Meld je opnieuw aan."));
    expect(went).toEqual([]);
  });

  it("says that the route is kept when a segment is refused for another reason", async () => {
    const { api } = await openEdit();
    api.hooks.before = (request) => (request.url.startsWith("/v1/segments") ? { status: 400, body: { code: "validation_failed", fields: [] } } : undefined);
    type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
    save();

    await vi.waitFor(() => expect(formError()).toBe("De route is bewaard, maar niet al haar stukjes. Probeer het opnieuw. Wat je invulde, blijft staan."));
  });

  // After a route without an answer, a read that fails says nothing new:
  // the screen still does not know, and says that, not that the connection
  // kept the route from being kept.
  it("still does not know whether the route is kept while it cannot read", async () => {
    const { api, went } = await openEdit();
    api.hooks.after = (request) => (request.url.startsWith("/v1/routes") ? "offline" : undefined);
    named("Voorbeeldgem Kerk omhoog").click();
    save();
    await vi.waitFor(() => expect(formError()).toContain("Het is niet zeker of de route bewaard is"));
    delete api.hooks.after;
    const written = api.writes().length;

    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    document.querySelector(".form__error")?.replaceChildren();
    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.unknown")));
    // Not sure is a warning, in orange, as everywhere (L8 of the UI review
    // of 3.9a).
    expect(formErrorKind()).toBe("form__error form__error--warning");
    expect(api.writes()).toHaveLength(written);
    expect(went).toEqual([]);
  });

  // The read before a next try can fail for a reason of its own: the
  // session is gone, or the server runs a newer build. The screen says that
  // reason, on every try (api/client.md, parts 6 and 7), and not "check your
  // connection", which never leads back to sign-in. What an earlier try left
  // unknown, stays unknown: nothing is sent while the read fails.
  describe("when the read before a next try fails for a reason of its own", () => {
    // A try whose route got no answer, as the visitor sees it: the form
    // says that it does not know. outdated: the server runs another build
    // than this page (build.ts).
    async function routeWithoutAnswer({ outdated = false }: { outdated?: boolean } = {}) {
      const api = playedApi({ today, ...network, routes: [structuredClone(route)], segments: structuredClone(segments) });
      const around = appAround(api, { search: `?id=${route.id}` });
      await showRouteEdit({ ...around.app, client: createClient(playedFetch(api), () => outdated) }, still);
      api.hooks.after = (request) => (request.url.startsWith("/v1/routes") ? "offline" : undefined);
      named("Voorbeeldgem Kerk omhoog").click();
      save();
      await vi.waitFor(() => expect(formError()).toContain("Het is niet zeker of de route bewaard is"));
      delete api.hooks.after;
      document.querySelector(".form__error")?.replaceChildren();
      return { api, went: around.went, written: api.writes().length };
    }

    it("says that the session is gone, and still not whether the route is kept", async () => {
      const { api, went, written } = await routeWithoutAnswer();
      api.state.signedIn = false;

      save();
      await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.unknownSignedOut")));
      // The next try reads again, and hears the same.
      document.querySelector(".form__error")?.replaceChildren();
      save();
      await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.unknownSignedOut")));

      expect(formError()).not.toContain("verbinding");
      expect(api.writes()).toHaveLength(written);
      expect(went).toEqual([]);
      // One message offers to sign in again: the second try took the place
      // of the first one's.
      expect(texts(".toast")).toEqual([expect.stringContaining(t("signIn.formStays"))]);
    });

    it("says that Turfer was updated when this page cannot read what the server answers", async () => {
      const { api, went, written } = await routeWithoutAnswer({ outdated: true });
      api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? { status: 200, body: { shape: "of a newer build" } } : undefined);

      save();

      await vi.waitFor(() => expect(formError()).toBe(t("app.outdated")));
      expect(api.writes()).toHaveLength(written);
      expect(went).toEqual([]);
    });

    it("says that the route is kept and not whether all its segments are, once the session is gone", async () => {
      const { api, went } = await openEdit();
      api.hooks.after = (request) => (request.url.startsWith("/v1/segments") ? "offline" : undefined);
      type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
      save();
      await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.keptUnknown")));
      delete api.hooks.after;
      document.querySelector(".form__error")?.replaceChildren();
      const written = api.writes().length;
      api.state.signedIn = false;

      save();

      await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.keptUnknownSignedOut")));
      expect(api.writes()).toHaveLength(written);
      expect(went).toEqual([]);
    });
  });

  // A line the screen never showed has a colour row the screen never saw,
  // so a picked colour goes on version 0, whatever the client learnt of the
  // row since. A colour that another device gave the line meanwhile is then
  // a conflict, never overwritten without a word (api/client.md, rule 2).
  // The screen then shows that colour (choice 9), and the try after that
  // keeps the route and leaves the colour as the other device chose it.
  it("writes a picked colour on version 0 for a line it never showed, and keeps the colour of another device", async () => {
    const { api, went } = await openNew();
    type(inputOf("Lijn"), "44");
    pickColour("Rood");
    addStop("Teststad Station");
    // The server makes the line, and its answer gets lost.
    api.hooks.after = (request) => (request.method === "PUT" && request.url.startsWith("/v1/lines/") ? "offline" : undefined);
    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.notSaved")));
    delete api.hooks.after;
    // Another device gives the new line a colour meanwhile.
    const made = api.state.lines.find((line) => line.public_number === "44");
    api.handle({ method: "PUT", url: `/v1/line-colors/${made?.id ?? ""}`, body: { color: "#15882E", base_version: 0 } });

    document.querySelector(".form__error")?.replaceChildren();
    save();

    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.colourConflict", { line: "44" })));
    expect(api.state.lineColors.find((row) => row.line_id === made?.id)?.color).toBe("#15882E");
    expect(api.state.routes).toEqual([]);
    expect(colourChosen()).toBe("Groen");

    save();
    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.lineColors.find((row) => row.line_id === made?.id)?.color).toBe("#15882E");
    expect(api.state.routes).toMatchObject([{ line_id: made?.id, stop_ids: [stops.station.id] }]);
  });

  // A line an earlier try made is found by its id on the next try, also
  // when another device made a second line of the number and kind since:
  // nothing else tells the two apart (step 3.9b, as the form for a ride
  // does).
  it("finds the line an earlier try made by its id, also when another device made a second one of the number", async () => {
    const { api, went } = await openNew();
    type(inputOf("Lijn"), "44");
    addStop("Teststad Station");
    api.hooks.before = (request) => (request.url.startsWith("/v1/routes") ? { status: 500, body: { code: "internal_error" } } : undefined);
    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.unknown")));
    delete api.hooks.before;
    const own = api.state.lines.find((line) => line.public_number === "44");
    // Another device makes a second bus 44.
    expect(api.handle({ method: "PUT", url: `/v1/lines/${playedId(977)}`, body: { public_number: "44", mode: "bus", base_version: 0 } })).toMatchObject({ status: 200 });

    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.routes).toMatchObject([{ line_id: own?.id }]);
  });

  // A route whose answer got lost is found kept by the read of the next
  // try: a colour that fails on that try leaves the route kept, and the
  // screen says so (step 3.9b).
  it("says that the route is kept when a read found it kept and its colour then failed", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api } = await openEdit({ lineColors: [colour] });
    named("Voorbeeldgem Kerk omhoog").click();
    api.hooks.after = (request) => (request.url.startsWith("/v1/routes") ? "offline" : undefined);
    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.unknown")));
    delete api.hooks.after;
    pickColour("Rood");
    api.state.lineColors[0] = { ...colour, color: "#15882E", version: 990 };

    save();

    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.keptColourConflict", { line: "3" })));
    expect(api.state.routes[0]?.stop_ids).toEqual([stops.station.id, stops.church.id, stops.market.id]);
  });

  // A distance or time typed for a segment goes after the colour: when the
  // colour fails, it was never sent. The route on show is then not kept as
  // it shows, and the screen says so and asks to save again, never that only
  // the colour is not kept (review of Codex on turfer#103).
  it("says that the route is not kept when the colour fails before a segment that changed", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api, went } = await openEdit({ lineColors: [colour] });
    type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
    pickColour("Rood");
    api.state.lineColors[0] = { ...colour, color: "#15882E", version: 990 };

    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.colourConflict", { line: "3" })));
    expect(api.writes().filter((write) => write.includes("/v1/segments"))).toEqual([]);

    save();
    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.segments.find((segment) => [segment.stop_a_id, segment.stop_b_id].sort().join() === [stops.station.id, stops.market.id].sort().join())?.distance_m).toBe(900);
  });

  // What the screen read after the conflict says whether the route is still
  // kept: one that another device wiped or changed meanwhile is not, and the
  // screen never says it is (review of CodeRabbit on turfer#103).
  it("says that the route is not kept when the read after a colour conflict finds it wiped", async () => {
    const colour = { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false };
    const { api } = await openEdit({ lineColors: [colour] });
    pickColour("Rood");
    api.state.lineColors[0] = { ...colour, color: "#15882E", version: 990 };
    Object.assign(api.state.routes[0]!, { deleted: true, version: 991 });

    save();

    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.colourConflict", { line: "3" })));
  });

  // The route as it was opened stays kept, whatever stops its colour.
  it.each([
    ["the session is gone", 401, "unauthenticated", "routeForm.error.keptColourSignedOut"],
    ["Turfer refuses it", 400, "validation_failed", "routeForm.error.keptColourNot"],
  ] as const)("says that the route is kept and its colour is not when %s", async (_name, status, code, key) => {
    const { api } = await openEdit();
    api.hooks.before = (request) => (request.url.startsWith("/v1/line-colors") ? { status, body: { code } } : undefined);
    pickColour("Donkerblauw");
    save();

    await vi.waitFor(() => expect(formError()).toBe(t(key, { line: "3" })));
  });

  it("says that the route is kept, and not whether its colour is, once the session is gone", async () => {
    const { api } = await openEdit();
    api.hooks.after = (request) => (request.url.startsWith("/v1/line-colors") ? "offline" : undefined);
    pickColour("Donkerblauw");
    save();
    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.keptColourUnknown", { line: "3" })));
    delete api.hooks.after;
    api.state.signedIn = false;

    save();

    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.keptColourUnknownSignedOut", { line: "3" })));
  });

  // A colour comes before the route: without an answer for it, the route
  // on show, with a stop moved, was never sent.
  it("says plainly that the route is not kept when the colour got no answer", async () => {
    const { api } = await openEdit();
    api.hooks.before = (request) => (request.url.startsWith("/v1/line-colors") ? "offline" : undefined);
    [...document.querySelectorAll<HTMLLabelElement>("fieldset label")].find((label) => label.textContent === "Donkerblauw")?.click();
    named("Voorbeeldgem Kerk omhoog").click();
    save();

    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.notSaved")));
    expect(api.writes().filter((write) => write.includes("/v1/routes"))).toEqual([]);
  });

  // A route that is opened and changed only in its colour is kept as it is:
  // a colour without an answer leaves it so, and the screen says that only
  // the colour is not known, never "the route is not kept" (step 3.9b).
  it("says that the route is kept and not whether its colour is, when only the colour got no answer", async () => {
    const { api } = await openEdit();
    api.hooks.before = (request) => (request.url.startsWith("/v1/line-colors") ? "offline" : undefined);
    pickColour("Donkerblauw");
    save();

    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.keptColourUnknown", { line: "3" })));
    expect(api.writes().filter((write) => write.includes("/v1/routes"))).toEqual([]);
  });

  // Review of #77: a field that holds only characters nobody sees is empty,
  // to the button that adds a stop and to the one that saves alike.
  it("takes a field of the next stop that holds only characters nobody sees as empty", async () => {
    const { went } = await openEdit();
    type(inputOf("Halte toevoegen"), "\u202e\u2066");
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(fieldErrors()).toEqual([]);
  });

  // A name that stands in the field of the next stop was typed for a
  // reason. Kept without it, the route lost a stop without a word: the
  // screen asks to add it or to empty the field, and sends nothing.
  it("keeps nothing while a stop is typed that is not added yet, and says so at the field", async () => {
    const { api, went } = await openEdit();
    type(inputOf("Halte toevoegen"), "Teststad Brug");
    save();
    await settle();

    expect(fieldErrors()).toEqual([t("routeForm.error.stopNotAdded")]);
    expect(formError()).toBe(t("form.check"));
    expect(api.writes()).toEqual([]);
    expect(went).toEqual([]);

    // Emptied, or added: then it is kept.
    type(inputOf("Halte toevoegen"), "");
    save();
    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
  });

  // What the visitor did not change is not written: a route whose line and
  // stops stay as they were is not sent again, so that its version stays
  // and a change of it on another device is not this screen's conflict.
  it("does not write a route whose stops stay as they were, only the segment that changed", async () => {
    const { api, went } = await openEdit();
    // Another device changed the route meanwhile: no business of a save
    // that only changes a segment.
    Object.assign(api.state.routes[0]!, { version: 800 });
    type(distanceOf("Teststad Station", "Teststad Markt"), "0,9");
    save();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.writes()).toEqual([`PUT /v1/segments/${stops.station.id}/${stops.market.id}`]);
    expect(api.state.routes[0]?.version).toBe(800);
  });

  it("writes a route again once its stops changed, also back to what they were after a write", async () => {
    const { api, went } = await openEdit();
    api.hooks.before = (request) => (request.url.startsWith("/v1/segments") ? { status: 500, body: { code: "internal_error" } } : undefined);
    named("Voorbeeldgem Kerk omhoog").click();
    type(distanceOf("Teststad Station", "Voorbeeldgem Kerk"), "2");
    save();
    await vi.waitFor(() => expect(formError()).toContain("De route is bewaard"));
    delete api.hooks.before;

    // Back as it opened: the server has the other order by now.
    named("Voorbeeldgem Kerk omlaag").click();
    save();
    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.writes().filter((write) => write.startsWith("PUT /v1/routes"))).toHaveLength(2);
    expect(api.state.routes[0]?.stop_ids).toEqual(route.stop_ids);
  });

  it("writes a new route again when its line changed after a write that came through", async () => {
    const { api, went } = await openNew({ segments: [] });
    type(inputOf("Lijn"), "3");
    addStop("Teststad Station");
    addStop("Teststad Markt");
    type(distanceOf("Teststad Station", "Teststad Markt"), "1");
    api.hooks.before = (request) => (request.url.startsWith("/v1/segments") ? { status: 500, body: { code: "internal_error" } } : undefined);
    save();
    await vi.waitFor(() => expect(formError()).toContain("De route is bewaard"));
    delete api.hooks.before;

    type(inputOf("Lijn"), "70a");
    save();
    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.calls.filter((call) => call.method === "PUT" && call.url.startsWith("/v1/routes")).map((call) => (call.body as { line_id: string }).line_id)).toEqual([lines.three.id, lines.seventy.id]);
  });

  // The server answered, and refused: the connection is not what failed.
  it("says that the route was refused, not that the connection failed, for a code it has no words of its own for", async () => {
    const { api } = await openEdit();
    api.hooks.before = (request) => (request.url.startsWith("/v1/routes") ? { status: 409, body: { code: "in_use" } } : undefined);
    named("Voorbeeldgem Kerk omhoog").click();
    save();

    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.refused")));
    expect(formError()).not.toContain("verbinding");
  });

  it("keeps the form, and says so, when the session is gone", async () => {
    const { api, went } = await openNew();
    type(inputOf("Lijn"), "3");
    addStop("Teststad Station");
    api.state.signedIn = false;

    save();

    await vi.waitFor(() => expect(formError()).toBe("De route is niet bewaard: je bent niet meer aangemeld. Meld je opnieuw aan."));
    expect(went).toEqual([]);
    expect(ladder()).toEqual(["Teststad Station"]);
  });

  // Beside the sentence above the main action, a message that stays offers
  // to sign in again (Beslissingen 2026-12-27, choice 8). The screen stays
  // until it is clicked, so that what is typed can still be copied first.
  it("offers to sign in again in a message that stays, and keeps the screen until it is clicked", async () => {
    const { api } = await openNew();
    type(inputOf("Lijn"), "3");
    addStop("Teststad Station");
    api.state.signedIn = false;
    save();

    await vi.waitFor(() => expect(formError()).toBe(t("routeForm.error.signedOut")));
    const message = document.querySelector<HTMLElement>(".toast[role=alert]");
    expect(message?.textContent).toContain(t("signIn.formStays"));
    expect(ladder()).toEqual(["Teststad Station"]);

    named("Opnieuw aanmelden", message ?? undefined).click();
    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("leaves someone who went elsewhere where they are", async () => {
    let onShow = true;
    const { api, went } = await openNew({}, () => onShow);
    type(inputOf("Lijn"), "3");
    addStop("Teststad Station");
    const held: (() => void)[] = [];
    api.hooks.wait = (request) => (request.method === "PUT" ? new Promise<void>((resolve) => held.push(resolve)) : undefined);

    save();
    await vi.waitFor(() => expect(held).toHaveLength(1));
    onShow = false;
    held[0]?.();
    await vi.waitFor(() => expect(api.state.routes).toHaveLength(1));
    await settle();

    expect(went).toEqual([]);
    expect(toast()).toBeNull();
  });

  it("sends what the form held at the click, whatever is typed while it is on its way", async () => {
    const { api, went } = await openNew();
    type(inputOf("Lijn"), "71");
    addStop("Teststad Station");
    addStop("Teststad Brug");
    type(distanceOf("Teststad Station", "Teststad Brug"), "1");
    const held: (() => void)[] = [];
    api.hooks.wait = (request) => (request.url.startsWith("/v1/lines") ? new Promise<void>((resolve) => held.push(resolve)) : undefined);

    save();
    await vi.waitFor(() => expect(held).toHaveLength(1));
    type(distanceOf("Teststad Station", "Teststad Brug"), "9");
    named("Teststad Brug omhoog").click();
    delete api.hooks.wait;
    held[0]?.();

    await vi.waitFor(() => expect(went).toEqual(["/app/routes"]));
    expect(api.state.routes[0]?.stop_ids[0]).toBe(stops.station.id);
    expect(api.state.segments.at(-1)).toMatchObject({ distance_m: 1000 });
  });
});

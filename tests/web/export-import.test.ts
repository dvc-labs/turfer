// @vitest-environment happy-dom
// Export and import at /app/export: the account's file to keep, and an import
// that first shows what it will do, asks which ride to keep at a departure
// the account has, and only then writes. The server is the played API;
// e2e/export.spec.ts drives the same screen in real browsers.
import { plainText } from "@turfer/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../apps/web/src/api.ts";
import { showExportImport } from "../../apps/web/src/export-import.ts";
import { appAround, lines, named, network, rideOf, routeOf, still, stops, t, texts, today } from "./app-fixture.ts";
import { type PlayedOptions, playedApi, playedFetch, playedId } from "./played-api.ts";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function open(options: Partial<PlayedOptions> = {}, still_: () => boolean = still) {
  const api = playedApi({ today, ...network, rides: [rideOf(1, { note: "Mijn rit" })], ...options });
  const { app, went } = appAround(api);
  await showExportImport(app, still_);
  return { api, app, went };
}

// An export file of another account: the same network under other ids, a
// ride at the departure the account has, and a ride of its own.
function theirFile(changes: Record<string, unknown>[] = []) {
  const id = (n: number) => playedId(600 + n);
  const ride = (n: number, values: Record<string, unknown>) => ({
    id: id(n),
    service_date: today,
    line_id: id(1),
    route_id: null,
    from_stop_id: id(11),
    to_stop_id: id(12),
    planned_departure: "07:42",
    planned_arrival: "07:51",
    departure_delay_min: null,
    arrival_delay_min: null,
    distance_m: 2100,
    distance_source: "manual",
    detour: false,
    vehicle_number: null,
    wallet_item_id: null,
    note: null,
    note_unreadable: false,
    ...values,
  });
  return {
    format: "turfer",
    version: 1,
    lines: [{ id: id(1), public_number: "3", mode: "bus", color: null }],
    stops: [
      { id: id(11), name: "Teststad Station", municipality: null },
      { id: id(12), name: "Teststad Markt", municipality: null },
    ],
    routes: [],
    segments: [],
    wallet: [],
    rides: [ride(20, { note: "Uit het bestand" }), ride(21, { planned_departure: "17:05", from_stop_id: id(12), to_stop_id: id(11) }), ...changes.map((values, n) => ride(30 + n, values))],
  };
}

// The visitor picks a file, as the file field hands it over.
async function pick(content: string, name = "turfer-export.json") {
  const input = document.querySelector<HTMLInputElement>(".file-button input")!;
  Object.defineProperty(input, "files", { value: [new File([content], name, { type: "application/json" })], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  for (let n = 0; n < 5; n++) await settle();
}

const told = () => texts('[aria-label="Wat er gebeurt"] .list-row__title');
const keepFile = () => document.querySelector<HTMLInputElement>("input[name^='keep-'][value='file']")!;
// The message at the bottom of the screen.
const message = () => document.querySelector(".toast__text")?.textContent ?? null;

describe("export and import, signed out", () => {
  it("asks to sign in", async () => {
    await open({ signedIn: false });

    expect(named("Aanmelden met Google")).toBeTruthy();
  });
});

describe("the export", () => {
  it("hands the visitor the account's file, named with today's date", async () => {
    const made = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:invented");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const saved: HTMLAnchorElement[] = [];
    document.addEventListener("click", (event) => {
      if (event.target instanceof HTMLAnchorElement && event.target.download) {
        event.preventDefault();
        saved.push(event.target);
      }
    });
    const { api } = await open();

    expect(document.title).toBe("Turfer · export en import");
    expect(document.querySelector("h1")?.textContent).toBe("Export en import");
    named("Bestand bewaren").click();
    for (let n = 0; n < 5; n++) await settle();

    expect(saved.map((link) => link.download)).toEqual([`turfer-export-${today}.json`]);
    const blob = made.mock.calls[0]![0] as Blob;
    const file = JSON.parse(await blob.text()) as { rides: { note: string | null }[] };
    expect(file.rides.map((ride) => ride.note)).toEqual(["Mijn rit"]);
    expect(api.writes()).toEqual([]);
    expect(message()).toBe("Je bestand is gemaakt: je browser bewaart het bij je downloads.");
  });

  it("says plainly that the file was not made when the server cannot give it", async () => {
    const { api } = await open();
    api.hooks.before = (request) => (request.url === "/v1/export" ? { status: 500, body: { code: "internal_error" } } : undefined);
    named("Bestand bewaren").click();
    for (let n = 0; n < 5; n++) await settle();

    expect(message()).toBe("Je bestand is niet gemaakt. Probeer het opnieuw.");
  });

  // A newer build answered with a file this page cannot read: a new load of
  // the page makes it. Said as such, as the screens that load say it, and
  // not as a file that could not be made (step 3.9b).
  it("says that Turfer was updated when a newer build answers the export", async () => {
    const api = playedApi({ today, ...network, rides: [rideOf(1)] });
    const { app } = appAround(api);
    await showExportImport({ ...app, client: createClient(playedFetch(api), () => true) }, still);
    api.hooks.before = (request) => (request.url === "/v1/export" ? { status: 200, body: { shape: "of a newer build" } } : undefined);
    named("Bestand bewaren").click();
    for (let n = 0; n < 5; n++) await settle();

    expect(message()).toBe(t("app.outdated"));
  });
});

describe("an import", () => {
  it("shows what it will do before it writes anything", async () => {
    const { api } = await open();
    await pick(JSON.stringify(theirFile()));

    expect(told()).toEqual(["1 rit komt erbij", "1 rit valt op een vertrekuur waar je al een andere rit hebt: kies welke je behoudt"]);
    expect(api.writes()).toEqual(["POST /v1/import/preview"]);
    // Both rides in the words of the list of rides, under their day and time.
    expect(texts(".subheading")).toContain("21 december 2026 om 07:42");
    expect(document.body.textContent).toContain("Jouw rit: 3Lijn 3 Teststad Station →naar Teststad Markt");
    expect(document.body.textContent).toContain("07:42 tot 07:51 · 9 min · 2,1 km · Mijn rit");
    expect(document.body.textContent).toContain("Uit het bestand: 3Lijn 3 Teststad Station →naar Teststad Markt");
    expect(document.body.textContent).toContain("07:42 tot 07:51 · 9 min · 2,1 km · Uit het bestand");
    // A screen reader hears which ride each choice is for.
    expect(texts("legend")).toContain("Welke rit behoud je op 21 december 2026 om 07:42?");
  });

  // Review of #77: the server plans on the file without the control
  // characters and marks that turn text, so the preview shows it that way:
  // a note that turned text around would not look like what comes in.
  it("shows the file as the import writes it, without the characters nobody sees", async () => {
    await open();
    const file = theirFile();
    Object.assign(file.rides[0]!, { note: "Uit het \u202ebestand\u001b" });
    await pick(JSON.stringify(file));

    expect(document.body.textContent).toContain("07:42 tot 07:51 · 9 min · 2,1 km · Uit het bestand");
    expect(plainText(document.body.textContent ?? "")).toBe(true);
  });

  it("shows every value that can make two rides differ: also the distance and the product", async () => {
    const pass = { id: playedId(70), kind: "own" as const, name: "Testpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2026-12-31", minimum_rides: 10, version: 70, deleted: false };
    await open({ wallet: [pass], rides: [rideOf(1, { wallet_item_id: pass.id, distance_m: 2300 })] });
    await pick(JSON.stringify(theirFile()));

    expect(document.body.textContent).toContain("07:42 tot 07:51 · 9 min · 2,3 km · Testpas");
    expect(document.body.textContent).toContain("07:42 tot 07:51 · 9 min · 2,1 km · Uit het bestand");
  });

  it("shows the route of a ride, so that two rides that differ only there do not look alike", async () => {
    const route = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, stops.church.id]);
    await open({ routes: [route], rides: [rideOf(1, { route_id: route.id, note: "Uit het bestand" })] });
    await pick(JSON.stringify(theirFile()));

    expect(document.body.textContent).toContain("07:42 tot 07:51 · 9 min · 2,1 km · Uit het bestand · route van Teststad Station tot Voorbeeldgem Kerk, 3 haltes");
    expect(document.body.textContent).toContain("Uit het bestand: 3Lijn 3 Teststad Station →naar Teststad Markt07:42 tot 07:51 · 9 min · 2,1 km · Uit het bestandWelke rit behoud je");
  });

  it("shows the file's ride as the import would write it: without a route that cannot come along", async () => {
    const file = theirFile();
    // A route of the file without the stop the ride leaves from: it cannot
    // come along with the ride.
    const route = { id: playedId(630), line_id: playedId(601), stop_ids: [playedId(612)] };
    const changed = { ...file, routes: [route], rides: file.rides.map((ride, n) => (n === 0 ? { ...ride, route_id: route.id } : ride)) };
    await open();
    await pick(JSON.stringify(changed));

    expect(document.body.textContent).toContain("07:42 tot 07:51 · 9 min · 2,1 km · Uit het bestand · zonder route: die past hier niet");
    expect(document.body.textContent).not.toContain("route van");
  });

  it("shows the account's note on the file's ride when the file could not open its own: that note stays", async () => {
    await open();
    await pick(JSON.stringify({ ...theirFile(), rides: [{ ...theirFile().rides[0]!, note: null, note_unreadable: true, vehicle_number: "5555" }] }));

    expect(document.body.textContent).toContain("Uit het bestand: 3Lijn 3 Teststad Station →naar Teststad Markt07:42 tot 07:51 · 9 min · 2,1 km · voertuig 5555 · Mijn rit");
  });

  it("shows the file's ride without a note when the file says it has none: the account's note goes", async () => {
    await open();
    await pick(JSON.stringify({ ...theirFile(), rides: [{ ...theirFile().rides[0]!, note: null, vehicle_number: "5555" }] }));

    expect(document.body.textContent).toContain("Uit het bestand: 3Lijn 3 Teststad Station →naar Teststad Markt07:42 tot 07:51 · 9 min · 2,1 km · voertuig 5555Welke rit behoud je");
  });

  it("shows the line and stops of the account that the file's ride would take, as they are named now", async () => {
    // An older export of this account: the line and the market had other
    // names then.
    const old = {
      format: "turfer",
      version: 1,
      lines: [{ id: lines.three.id, public_number: "3oud", mode: "bus", color: null }],
      stops: [
        { id: stops.station.id, name: "Teststad Station", municipality: null },
        { id: stops.market.id, name: "Teststad Oude Markt", municipality: null },
      ],
      routes: [],
      segments: [],
      wallet: [],
      rides: [{ ...theirFile().rides[0]!, line_id: lines.three.id, from_stop_id: stops.station.id, to_stop_id: stops.market.id }],
    };
    await open();
    await pick(JSON.stringify(old));

    expect(document.body.textContent).toContain("Uit het bestand: 3Lijn 3 Teststad Station →naar Teststad Markt");
    expect(document.body.textContent).not.toContain("Oude Markt");
    expect(document.body.textContent).not.toContain("3oud");

    // A product it keeps is the account's, under the name the account gives it.
    const pass = { id: playedId(70), kind: "own" as const, name: "Winterpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2026-12-31", minimum_rides: 10, version: 70, deleted: false };
    document.body.replaceChildren();
    await open({ wallet: [pass] });
    const { id, kind, first_day, last_day, price_cents, minimum_rides } = pass;
    const fileItem = { id, kind, first_day, last_day, price_cents, minimum_rides, name: "Oude pas" };
    await pick(JSON.stringify({ ...old, wallet: [fileItem], rides: [{ ...old.rides[0]!, wallet_item_id: pass.id }] }));
    expect(document.body.textContent).toContain("2,1 km · Winterpas · Uit het bestand");
    expect(document.body.textContent).not.toContain("Oude pas");
  });

  it("shows the route of the account that the file's ride would take, not the file's older one", async () => {
    // An older export of this account: its route went from the station to
    // the market; the account's route now goes on to the church.
    const route = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, stops.church.id]);
    const old = {
      format: "turfer",
      version: 1,
      lines: [{ id: lines.three.id, public_number: "3", mode: "bus", color: null }],
      stops: Object.values(stops).map(({ id, name, municipality }) => ({ id, name, municipality })),
      routes: [{ id: route.id, line_id: lines.three.id, stop_ids: [stops.station.id, stops.market.id] }],
      segments: [],
      wallet: [],
      rides: [{ ...theirFile().rides[0]!, line_id: lines.three.id, from_stop_id: stops.station.id, to_stop_id: stops.market.id, route_id: route.id }],
    };
    await open({ routes: [route] });
    await pick(JSON.stringify(old));

    expect(document.body.textContent).toContain("Uit het bestand · route van Teststad Station tot Voorbeeldgem Kerk, 3 haltes");
    expect(document.body.textContent).not.toContain("2 haltes");
  });

  // Two routes of one line between the same two stops, with as many stops,
  // read the same by their ends and their length. Then every stop is named,
  // on both rides: which ride to keep is the difference between them.
  it("names every stop of both routes where the ends and the length do not tell them apart", async () => {
    const route = routeOf(1, lines.three.id, [stops.station.id, stops.church.id, stops.market.id]);
    const id = (n: number) => playedId(600 + n);
    const file = theirFile();
    const other = {
      ...file,
      stops: [...file.stops, { id: id(13), name: "Teststad Brug", municipality: null }],
      routes: [{ id: id(40), line_id: id(1), stop_ids: [id(11), id(13), id(12)] }],
      rides: [{ ...file.rides[0]!, route_id: id(40) }],
    };
    await open({ routes: [route], rides: [rideOf(1, { note: "Mijn rit", route_id: route.id })] });
    await pick(JSON.stringify(other));

    expect(document.body.textContent).toContain("Mijn rit · route langs Teststad Station, Voorbeeldgem Kerk, Teststad Markt");
    expect(document.body.textContent).toContain("Uit het bestand · route langs Teststad Station, Teststad Brug, Teststad Markt");
    expect(document.body.textContent).not.toContain("3 haltes");
  });

  // The same route on both rides is no difference between them: it stays
  // short.
  it("keeps a route short where both rides take the same one", async () => {
    const route = routeOf(1, lines.three.id, [stops.station.id, stops.church.id, stops.market.id]);
    const id = (n: number) => playedId(600 + n);
    const file = theirFile();
    const same = {
      ...file,
      stops: [...file.stops, { id: id(13), name: "Voorbeeldgem Kerk", municipality: null }],
      routes: [{ id: id(40), line_id: id(1), stop_ids: [id(11), id(13), id(12)] }],
      rides: [{ ...file.rides[0]!, route_id: id(40) }],
    };
    await open({ routes: [route], rides: [rideOf(1, { note: "Mijn rit", route_id: route.id })] });
    await pick(JSON.stringify(same));

    expect(document.body.textContent).toContain("Uit het bestand · route van Teststad Station tot Teststad Markt, 3 haltes");
    expect(document.body.textContent).not.toContain("route langs");
  });

  it("keeps the account's ride unless the Turfer keeps the file's, and goes back to the rides", async () => {
    const { api, went } = await open();
    let cursorTold: unknown;
    api.hooks.after = (request, given) => {
      if (request.url === "/v1/import/preview") cursorTold = (given.body as { cursor: number }).cursor;
      return undefined;
    };
    await pick(JSON.stringify(theirFile()));
    keepFile().click();
    named("Importeren").click();
    for (let n = 0; n < 5; n++) await settle();

    expect(cursorTold).toBeGreaterThan(0);
    expect(api.writes()).toEqual(["POST /v1/import/preview", "POST /v1/import"]);
    const sent = api.calls.find((call) => call.url === "/v1/import")?.body as { keep_file: unknown[]; base_cursor: number };
    expect(sent.keep_file).toEqual([{ ride_id: rideOf(1).id, version: rideOf(1).version }]);
    // On the account the preview looked at.
    expect(sent.base_cursor).toBe(cursorTold);
    expect(api.state.rides.find((ride) => ride.id === rideOf(1).id)?.note).toBe("Uit het bestand");
    expect(went).toEqual(["/app/rides"]);
    expect(message()).toBe("Ingelezen: 1 rit erbij, 1 rit vervangen.");
  });

  it("shows in red that a ride of the file takes the place of the Turfer's own", async () => {
    await open();
    await pick(JSON.stringify(theirFile()));
    const main = () => named("Importeren");

    expect(keepFile().closest(".choice-group__option")?.classList.contains("choice-group__option--danger")).toBe(true);
    expect(main().className).toBe("button button--primary");
    keepFile().click();
    expect(main().className).toBe("button button--danger");
    document.querySelector<HTMLInputElement>("input[name^='keep-'][value='mine']")!.click();
    expect(main().className).toBe("button button--primary");
  });

  it("sends no choice when the Turfer keeps their own ride", async () => {
    const { api } = await open();
    await pick(JSON.stringify(theirFile()));
    named("Importeren").click();
    for (let n = 0; n < 5; n++) await settle();

    const sent = api.calls.find((call) => call.url === "/v1/import")?.body as { keep_file: unknown[] };
    expect(sent.keep_file).toEqual([]);
    expect(api.state.rides.find((ride) => ride.id === rideOf(1).id)?.note).toBe("Mijn rit");
  });

  it("says that there is nothing to add when the account has all of it", async () => {
    const { api } = await open();
    const own = api.handle({ method: "GET", url: "/v1/export" }) as { body: unknown };
    await pick(JSON.stringify(own.body));

    expect(told()).toEqual(["1 rit heb je al"]);
    expect(document.body.textContent).toContain("Alles uit dit bestand heb je al.");
  });

  it("says that a file adds nothing when all of it falls away, never that the account has it", async () => {
    await open();
    await pick(JSON.stringify({ ...theirFile(), rides: theirFile().rides.map((ride) => ({ ...ride, service_date: "2026-11-30" })) }));

    expect(told()).toEqual(["2 ritten van vóór 1 december 2026 vallen weg"]);
    expect(document.body.textContent).toContain("Dit bestand voegt niets toe.");
    expect(document.body.textContent).not.toContain("Alles uit dit bestand heb je al.");
    expect(() => named("Importeren")).toThrow();
  });

  it("says what falls away, and why", async () => {
    await open();
    await pick(JSON.stringify(theirFile([{ service_date: "2026-11-30" }, { service_date: "2026-12-22", planned_departure: "09:00" }])));

    expect(told()).toEqual([
      "1 rit komt erbij",
      "1 rit valt op een vertrekuur waar je al een andere rit hebt: kies welke je behoudt",
      "1 rit van vóór 1 december 2026 valt weg",
      "1 rit later dan vandaag valt weg",
    ]);
  });

  it("says plainly what is wrong with a file that is no export, is damaged, or comes from a newer Turfer, and sends nothing", async () => {
    const { api } = await open();
    const messages: (string | null)[] = [];
    for (const content of ['{"app":"another-app","v":2}', JSON.stringify(theirFile()).slice(0, 80), JSON.stringify({ ...theirFile(), version: 2 })]) {
      await pick(content);
      messages.push(message());
    }

    expect(messages).toEqual([
      "Dit bestand is geen export van Turfer. Er is niets ingelezen.",
      "Dit bestand is beschadigd. Er is niets ingelezen.",
      "Dit bestand komt van een nieuwere versie van Turfer. Er is niets ingelezen.",
    ]);
    expect(api.writes()).toEqual([]);
  });

  it("refuses in its own words when the account may have no more lines, and writes nothing", async () => {
    const { api } = await open({ settings: { own_lines: 2 } });
    await pick(JSON.stringify({ ...theirFile(), lines: [{ id: playedId(601), public_number: "9", mode: "tram", color: null }] }));

    expect(message()).toBe("Er is niets ingelezen: met dit bestand kom je boven het hoogste aantal eigen lijnen.");
    expect(api.writes()).toEqual(["POST /v1/import/preview"]);
  });

  // A refusal wrote nothing, whatever its code: the screen says so, and does
  // not read again as after an answer that got lost. What an answer means
  // comes from outcomeOf (api/client.md, part 11). Until 3.9b every code
  // without words of its own read as "Turfer does not know whether the file
  // is in".
  it.each([
    ["validation_failed", 400],
    ["origin_not_allowed", 403],
    ["ride_day_full", 409],
  ])("says that nothing came in when Turfer refuses the import with %s, and reads nothing again", async (code, status) => {
    const { api } = await open();
    await pick(JSON.stringify(theirFile()));
    api.hooks.before = (request) => (request.url === "/v1/import" ? { status, body: { code } } : undefined);
    named("Importeren").click();
    for (let n = 0; n < 8; n++) await settle();

    expect(message()).toBe(t("export.import.refused"));
    expect(api.writes()).toEqual(["POST /v1/import/preview", "POST /v1/import"]);
    expect(api.state.rides).toHaveLength(1);
    expect(named("Importeren").hasAttribute("disabled")).toBe(false);
  });

  // A newer build answered the import: it is in, and this page cannot read
  // what it says. The screen says to load the page anew, and reads nothing
  // again: the next load does.
  it("says that Turfer was updated when a newer build answers the import, and reads nothing again", async () => {
    const api = playedApi({ today, ...network, rides: [rideOf(1, { note: "Mijn rit" })] });
    const { app } = appAround(api);
    let newer = false;
    await showExportImport({ ...app, client: createClient(playedFetch(api), () => newer) }, still);
    await pick(JSON.stringify(theirFile()));
    newer = true;
    api.hooks.after = (request) => (request.url === "/v1/import" ? { status: 200, body: { shape: "of a newer build" } } : undefined);
    named("Importeren").click();
    for (let n = 0; n < 8; n++) await settle();

    expect(message()).toBe(t("app.outdated"));
    expect(api.writes()).toEqual(["POST /v1/import/preview", "POST /v1/import"]);
    expect(api.state.rides).toHaveLength(2);
  });

  // A newer build answered the check of a file: this page cannot read what
  // it says, and a new load of the page can.
  it("says that Turfer was updated when a newer build answers the check of a file", async () => {
    const api = playedApi({ today, ...network, rides: [rideOf(1, { note: "Mijn rit" })] });
    const { app } = appAround(api);
    await showExportImport({ ...app, client: createClient(playedFetch(api), () => true) }, still);
    api.hooks.before = (request) => (request.url === "/v1/import/preview" ? { status: 200, body: { shape: "of a newer build" } } : undefined);
    await pick(JSON.stringify(theirFile()));

    expect(message()).toBe(t("app.outdated"));
  });

  // The check of a file that Turfer refuses, with no words of its own, is
  // no connection that failed: trying again changes nothing.
  it("says that Turfer did not take the file when it refuses to check it", async () => {
    const { api } = await open();
    api.hooks.before = (request) => (request.url === "/v1/import/preview" ? { status: 403, body: { code: "origin_not_allowed" } } : undefined);
    await pick(JSON.stringify(theirFile()));

    expect(message()).toBe(t("export.import.refused"));
    expect(api.writes()).toEqual(["POST /v1/import/preview"]);
  });

  it("shows the preview again when the account changed after it, and writes nothing then", async () => {
    const { api } = await open();
    await pick(JSON.stringify(theirFile()));
    keepFile().click();
    // Another device changes the ride after the preview.
    Object.assign(api.state.rides[0]!, { note: "Elders gewijzigd", version: 777 });
    named("Importeren").click();
    for (let n = 0; n < 8; n++) await settle();

    expect(message()).toBe("Je account is intussen veranderd. Kijk opnieuw na wat er gebeurt en kies opnieuw welke rit je behoudt.");
    expect(api.writes()).toEqual(["POST /v1/import/preview", "POST /v1/import", "POST /v1/import/preview"]);
    expect(api.state.rides[0]!.note).toBe("Elders gewijzigd");
    expect(told()).toContain("1 rit valt op een vertrekuur waar je al een andere rit hebt: kies welke je behoudt");
    // The ride as it is now, and every choice back on the Turfer's own.
    expect(document.body.textContent).toContain("Elders gewijzigd");
    expect(keepFile().checked).toBe(false);
  });

  // What is written is what the preview showed. Anything another device
  // wrote since, also where no choice names it, makes the import of now
  // another one than the Turfer saw: the server refuses on the cursor of the
  // preview, and the screen shows the preview of now.
  it("shows the preview again when anything in the account changed after it, also without a choice, and writes nothing then", async () => {
    const { api } = await open();
    await pick(JSON.stringify(theirFile()));
    // Another device makes a line after the preview.
    expect(api.handle({ method: "PUT", url: `/v1/lines/${playedId(970)}`, body: { public_number: "9", mode: "bus", base_version: 0 } })).toMatchObject({ status: 200 });
    const rides = structuredClone(api.state.rides);
    named("Importeren").click();
    for (let n = 0; n < 8; n++) await settle();

    expect(message()).toBe("Je account is intussen veranderd. Kijk opnieuw na wat er gebeurt en kies opnieuw welke rit je behoudt.");
    expect(api.writes().filter((write) => write.startsWith("POST"))).toEqual(["POST /v1/import/preview", "POST /v1/import", "POST /v1/import/preview"]);
    expect(api.state.rides).toEqual(rides);

    // The import of the preview of now is taken.
    named("Importeren").click();
    for (let n = 0; n < 8; n++) await settle();
    expect(api.state.rides).toHaveLength(rides.length + 1);
  });

  it("never says nothing came in when the answer of the import got lost, and shows what the account has now", async () => {
    const { api } = await open();
    await pick(JSON.stringify(theirFile()));
    // The server writes, and the answer never comes back.
    api.hooks.after = (request) => (request.url === "/v1/import" ? "offline" : undefined);
    named("Importeren").click();
    for (let n = 0; n < 8; n++) await settle();

    expect(message()).toBe("Turfer weet niet of het bestand is ingelezen. Kijk opnieuw na wat er gebeurt.");
    // The ride that came in is there now; the Turfer's own ride stayed, so
    // its choice is asked again.
    expect(told()).toEqual(["1 rit heb je al", "1 rit valt op een vertrekuur waar je al een andere rit hebt: kies welke je behoudt"]);
  });

  // The answer of the import got lost and the connection stays away: the
  // preview that would say what the account has now cannot come either.
  // What the screen does not know, it still says; "could not check the
  // file" alone hid that the file may be in.
  it("still says that it does not know whether the file is in when it cannot look after an import without an answer", async () => {
    const { api } = await open();
    await pick(JSON.stringify(theirFile()));
    api.hooks.after = (request) => (request.url === "/v1/import" ? "offline" : undefined);
    api.hooks.before = (request) => (request.url === "/v1/import/preview" ? "offline" : undefined);
    named("Importeren").click();
    for (let n = 0; n < 8; n++) await settle();

    expect(message()).toBe(t("export.import.unknownUnreachable"));
    expect(message()).toContain("Turfer weet niet of het bestand is ingelezen");
    // The file is in: nothing on the screen says it is not.
    expect(api.state.rides).toHaveLength(2);
    expect(told()).toEqual([]);
  });

  // Found by CodeRabbit: the preview after an import without an answer can
  // find no room (server_busy), likely when that very import still writes,
  // and its own words said that nothing was read in. The file may be in.
  it("still says that it does not know whether the file is in when the preview after an import without an answer finds no room", async () => {
    const { api } = await open();
    await pick(JSON.stringify(theirFile()));
    api.hooks.after = (request) => (request.url === "/v1/import" ? "offline" : undefined);
    api.hooks.before = (request) => (request.url === "/v1/import/preview" ? { status: 503, body: { code: "server_busy" } } : undefined);
    named("Importeren").click();
    for (let n = 0; n < 8; n++) await settle();

    expect(message()).toBe(t("export.import.unknownUnreachable"));
    expect(message()).not.toContain("Er is niets ingelezen");
    expect(api.state.rides).toHaveLength(2);
  });

  it("says that a file is too large for an import, in words of its own", async () => {
    const { api } = await open();
    api.hooks.before = (request) => (request.url === "/v1/import/preview" ? { status: 413, body: { code: "payload_too_large" } } : undefined);
    await pick(JSON.stringify(theirFile()));

    expect(message()).toBe(t("export.import.tooLarge"));
    expect(message()).toContain("te groot");
    expect(api.writes()).toEqual(["POST /v1/import/preview"]);
  });

  // The server reads one import at a time, and each account has one place
  // in the queue for it (http/limits.ts).
  it.each(["/v1/import/preview", "/v1/import"])("says that Turfer is busy and to try again in a minute, when %s finds no room", async (url) => {
    const { api } = await open();
    const busy = { status: 503, body: { code: "server_busy" } };
    api.hooks.before = (request) => (request.url === url ? busy : undefined);
    await pick(JSON.stringify(theirFile()));
    if (url === "/v1/import") {
      named("Importeren").click();
      for (let n = 0; n < 8; n++) await settle();
    }

    expect(message()).toBe(t("export.import.busy"));
    expect(message()).toContain("over een minuut opnieuw");
    expect(api.state.rides).toHaveLength(1);
  });

  it("asks again when the import was never sent: nothing was written", async () => {
    const { api } = await open();
    await pick(JSON.stringify(theirFile()));
    api.hooks.before = (request) => (request.url === "/v1/import" ? "offline" : undefined);
    named("Importeren").click();
    for (let n = 0; n < 8; n++) await settle();

    expect(message()).toBe("Turfer weet niet of het bestand is ingelezen. Kijk opnieuw na wat er gebeurt.");
    expect(told()).toContain("1 rit komt erbij");
    expect(named("Importeren")).toBeTruthy();
  });

  it("shows the ride of the account as it is when the preview comes, also after a change on another device", async () => {
    const { api } = await open();
    // Another device changes the ride after the screen read it.
    Object.assign(api.state.rides[0]!, { note: "Op de telefoon", version: 555 });
    await pick(JSON.stringify(theirFile()));

    expect(document.body.textContent).toContain("Op de telefoon");
    // The old note is gone from the screen; "Mijn ritten" in the header is
    // the way to the rides.
    expect(document.querySelector("main")?.textContent).not.toContain("Mijn rit");
    keepFile().click();
    named("Importeren").click();
    for (let n = 0; n < 5; n++) await settle();

    const sent = api.calls.find((call) => call.url === "/v1/import")?.body as { keep_file: unknown[] };
    expect(sent.keep_file).toEqual([{ ride_id: rideOf(1).id, version: 555 }]);
  });

  it("keeps the preview of the file picked last, also when an earlier one answers later", async () => {
    const { api } = await open();
    let release = () => undefined as void;
    let first = true;
    api.hooks.wait = (request) => {
      if (request.url !== "/v1/import/preview" || !first) return undefined;
      first = false;
      return new Promise<void>((resolve) => (release = resolve));
    };
    const slow = pick(JSON.stringify(theirFile()));
    await settle();
    const own = api.handle({ method: "GET", url: "/v1/export" }) as { body: unknown };
    await pick(JSON.stringify(own.body));
    release();
    await slow;
    for (let n = 0; n < 5; n++) await settle();

    expect(told()).toEqual(["1 rit heb je al"]);
    expect(() => named("Importeren")).toThrow();
  });

  it("takes no other file while an import is on its way", async () => {
    const { api } = await open();
    await pick(JSON.stringify(theirFile()));
    let release = () => undefined as void;
    api.hooks.wait = (request) => (request.url === "/v1/import" ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    named("Importeren").click();
    await settle();

    expect(document.querySelector<HTMLInputElement>(".file-button input")!.disabled).toBe(true);
    release();
  });

  it("says what came in, also when it was no ride", async () => {
    const { went } = await open();
    const file = theirFile();
    await pick(JSON.stringify({ ...file, lines: [...file.lines, { id: playedId(609), public_number: "9", mode: "tram", color: null }], rides: [] }));
    named("Importeren").click();
    for (let n = 0; n < 5; n++) await settle();

    expect(went).toEqual(["/app/rides"]);
    expect(message()).toBe("Ingelezen: 1 lijn erbij.");
  });

  it("shows the sign-in screen when the session is gone", async () => {
    const { api } = await open();
    api.state.signedIn = false;
    await pick(JSON.stringify(theirFile()));

    expect(named("Aanmelden met Google")).toBeTruthy();
  });

  it("leaves someone who went elsewhere where they are", async () => {
    let onShow = true;
    const { api } = await open({}, () => onShow);
    let release = () => undefined as void;
    api.hooks.wait = (request) => (request.url === "/v1/import/preview" ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    const picking = pick(JSON.stringify(theirFile()));
    await settle();
    onShow = false;
    document.body.replaceChildren();
    release();
    await picking;
    for (let n = 0; n < 5; n++) await settle();

    expect(document.body.textContent).toBe("");
  });
});

describe("the rides", () => {
  it("lead to export and import", async () => {
    const { showRides } = await import("../../apps/web/src/rides.ts");
    const api = playedApi({ today, ...network, rides: [rideOf(1)] });
    const { app } = appAround(api);
    await showRides(app, still);

    expect(named("Export en import").getAttribute("href")).toBe("/app/export");
    expect(lines.three && stops.station).toBeTruthy();
  });
});

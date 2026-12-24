// @vitest-environment happy-dom
// Export and import at /app/export: the account's file to keep, and an import
// that first shows what it will do, asks which ride to keep at a departure
// the account has, and only then writes. The server is the played API;
// e2e/export.spec.ts drives the same screen in real browsers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showExportImport } from "../../apps/web/src/export-import.ts";
import { appAround, lines, named, network, rideOf, still, stops, texts, today } from "./app-fixture.ts";
import { type PlayedOptions, playedApi, playedId } from "./played-api.ts";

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
    expect(message()).toBe("Je bestand is bewaard.");
  });

  it("says plainly that the file was not made when the server cannot give it", async () => {
    const { api } = await open();
    api.hooks.before = (request) => (request.url === "/v1/export" ? { status: 500, body: { code: "internal_error" } } : undefined);
    named("Bestand bewaren").click();
    for (let n = 0; n < 5; n++) await settle();

    expect(message()).toBe("Je bestand is niet gemaakt. Probeer het opnieuw.");
  });
});

describe("an import", () => {
  it("shows what it will do before it writes anything", async () => {
    const { api } = await open();
    await pick(JSON.stringify(theirFile()));

    expect(told()).toEqual(["1 rit komt erbij", "1 rit heb je al op hetzelfde vertrekuur, anders: kies welke je houdt"]);
    expect(api.writes()).toEqual(["POST /v1/import/preview"]);
    expect(document.body.textContent).toContain("Uit het bestand: Lijn 3 · Teststad Station →naar Teststad Markt · 07:42 – 07:51 · notitie: Uit het bestand");
    expect(document.body.textContent).toContain("Jouw rit: Lijn 3 · Teststad Station →naar Teststad Markt · 07:42 – 07:51 · notitie: Mijn rit");
  });

  it("keeps the account's ride unless the Turfer keeps the file's, and goes back to the rides", async () => {
    const { api, went } = await open();
    await pick(JSON.stringify(theirFile()));
    keepFile().click();
    named("Importeren").click();
    for (let n = 0; n < 5; n++) await settle();

    expect(api.writes()).toEqual(["POST /v1/import/preview", "POST /v1/import"]);
    const sent = api.calls.find((call) => call.url === "/v1/import")?.body as { keep_file: unknown[] };
    expect(sent.keep_file).toEqual([{ ride_id: rideOf(1).id, version: rideOf(1).version }]);
    expect(api.state.rides.find((ride) => ride.id === rideOf(1).id)?.note).toBe("Uit het bestand");
    expect(went).toEqual(["/app/rides"]);
    expect(message()).toBe("Ingelezen: 1 rit erbij, 1 rit vervangen.");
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
    expect(() => named("Importeren")).toThrow();
  });

  it("says what falls away, and why", async () => {
    await open();
    await pick(JSON.stringify(theirFile([{ service_date: "2026-11-30" }, { service_date: "2026-12-22", planned_departure: "09:00" }])));

    expect(told()).toEqual([
      "1 rit komt erbij",
      "1 rit heb je al op hetzelfde vertrekuur, anders: kies welke je houdt",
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

    expect(message()).toBe("Dit bestand heeft meer lijnen dan je account mag hebben. Er is niets ingelezen.");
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

    expect(message()).toBe("Je account veranderde sinds de voorvertoning. Kijk ze opnieuw na.");
    expect(api.writes()).toEqual(["POST /v1/import/preview", "POST /v1/import", "POST /v1/import/preview"]);
    expect(api.state.rides[0]!.note).toBe("Elders gewijzigd");
    expect(told()).toContain("1 rit heb je al op hetzelfde vertrekuur, anders: kies welke je houdt");
  });

  it("keeps the preview, and says so, when the import gets no answer", async () => {
    const { api } = await open();
    await pick(JSON.stringify(theirFile()));
    api.hooks.before = (request) => (request.url === "/v1/import" ? "offline" : undefined);
    named("Importeren").click();
    for (let n = 0; n < 5; n++) await settle();

    expect(message()).toBe("Er is niets ingelezen. Probeer het opnieuw.");
    expect(named("Importeren")).toBeTruthy();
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

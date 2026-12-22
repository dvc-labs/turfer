// @vitest-environment happy-dom
// The screen of the rides at /app/rides: the list, the calendar, wiping a
// ride and bringing it back. The server is the played API; e2e/rides.spec.ts
// drives the same screen in real browsers.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { showRides } from "../../apps/web/src/rides.ts";
import { appAround, dialog, lines, named, network, rideOf, still, stops, t, texts, toast, today } from "./app-fixture.ts";
import { type PlayedOptions, playedApi } from "./played-api.ts";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

const rides = [
  rideOf(1, { service_date: "2026-12-20", planned_departure: "17:05", planned_arrival: "17:31", line_id: lines.seventy.id, from_stop_id: stops.church.id, to_stop_id: stops.station.id, distance_m: 8400 }),
  rideOf(2),
  rideOf(3, { planned_departure: "18:10", planned_arrival: "18:20", departure_delay_min: 3, arrival_delay_min: 5, detour: true, note: "Druk", vehicle_number: "5512" }),
];

async function open(options: Partial<PlayedOptions> = {}) {
  const api = playedApi({ today, ...network, rides: structuredClone(rides), ...options });
  const { app, went } = appAround(api);
  await showRides(app, still);
  return { api, app, went };
}

const rows = () => [...document.querySelectorAll<HTMLElement>(".list-row")];
const titles = () => texts(".list-row__title");

describe("the rides, signed out", () => {
  it("asks to sign in, and shows no ride", async () => {
    await open({ signedIn: false });

    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(rows()).toEqual([]);
  });
});

describe("the list of rides", () => {
  it("shows every ride, the latest first, with its line, stops, times and distance", async () => {
    await open({ lineColors: [{ line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false }] });

    expect(document.title).toBe("Turfer · ritten");
    expect(document.querySelector("h1")?.textContent).toBe("Ritten");
    expect(titles()).toEqual(["3Lijn 3 Teststad Station →naar Teststad Markt", "3Lijn 3 Teststad Station →naar Teststad Markt", "70aLijn 70a Voorbeeldgem Kerk →naar Teststad Station"]);
    expect(texts(".list-row__lead")).toEqual(["ma 21/12", "ma 21/12", "zo 20/12"]);
    expect(texts(".list-row__meta")).toEqual([
      "18:10 tot 18:20 · echt 18:13 tot 18:25 · 12 min · 2,1 km (omleiding) · voertuig 5512 · Druk",
      "07:42 tot 07:51 · 9 min · 2,1 km",
      "17:05 tot 17:31 · 26 min · 8,4 km",
    ]);
    expect(document.querySelector(".section-header__count")?.textContent).toBe("3 ritten");
    // The colour of the line, as the account keeps it.
    expect(rows()[0]?.querySelector<HTMLElement>(".line-badge")?.style.getPropertyValue("--line-colour")).toBe("#0056A4");
  });

  it("has one main action, a link to the form for a new ride", async () => {
    await open();
    const primary = [...document.querySelectorAll<HTMLAnchorElement>(".button--primary")];

    expect(primary.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["Nieuwe rit", "/app/rides/new"]]);
    expect(named("Afmelden")).toBeTruthy();
  });

  it("gives each ride its return, its form and a way to wipe it", async () => {
    await open();
    const actions = [...(rows()[1]?.querySelectorAll(".list-row__actions > *") ?? [])];

    expect(actions.map((action) => [action.tagName, action.textContent, action.getAttribute("href")])).toEqual([
      ["A", "Terugrit", `/app/rides/new?return=${rides[1]?.id ?? ""}`],
      ["A", "Bewerk", `/app/rides/edit?id=${rides[1]?.id ?? ""}`],
      ["BUTTON", "Wis", null],
    ]);
  });

  it("says so while there is no ride yet", async () => {
    await open({ rides: [] });

    expect(rows()).toEqual([]);
    expect(document.querySelector(".empty-state h2")?.textContent).toBe("Nog geen ritten");
    expect(document.querySelectorAll(".button--primary")).toHaveLength(1);
  });

  it("leaves out a ride that was wiped elsewhere", async () => {
    await open({ rides: [rideOf(1), rideOf(2, { deleted: true, planned_departure: "09:00" })] });

    expect(rows()).toHaveLength(1);
  });

  it("is what the screen is when the rides cannot be loaded", async () => {
    const api = playedApi({ today, ...network });
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    const { app } = appAround(api);
    await showRides(app, still);

    expect(document.querySelector("main")?.textContent).toContain("Je ritten konden niet geladen worden.");
    expect(toast()).toBeNull();
  });

  it("draws nothing once another screen is on show", async () => {
    const api = playedApi({ today, ...network, rides: structuredClone(rides) });
    const { app } = appAround(api);
    await showRides(app, () => false);

    expect(rows()).toEqual([]);
  });
});

describe("wiping a ride", () => {
  it("takes it from the list and offers to undo it for a few seconds", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();

    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect(api.writes()).toEqual([`DELETE /v1/rides/${rides[1]?.id ?? ""}?base_version=102`]);
    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist");
    expect(toast()?.getAttribute("role")).toBe("status");
    expect(named("Ongedaan maken", toast() ?? document)).toBeTruthy();
    expect(document.querySelector(".section-header__count")?.textContent).toBe("2 ritten");
  });

  it("brings the same ride back on undo, without making a new one", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const tombstone = api.state.rides.find((ride) => ride.id === rides[1]?.id);
    expect(tombstone?.deleted).toBe(true);

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(rows()).toHaveLength(3));
    const put = api.calls.at(-1);
    expect([put?.method, put?.url]).toEqual(["PUT", `/v1/rides/${rides[1]?.id ?? ""}`]);
    expect(put?.body).toMatchObject({ base_version: tombstone?.version, service_date: today, planned_departure: "07:42", distance_m: 2100 });
    expect(api.state.rides).toHaveLength(3);
    expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)?.deleted).toBe(false);
    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit teruggezet");
  });

  it("keeps the ride and says so when the server does not answer", async () => {
    const { api } = await open();
    api.hooks.before = (request) => (request.method === "DELETE" ? "offline" : undefined);
    named("Wis", rows()[1]).click();

    await vi.waitFor(() => expect(toast()?.getAttribute("role")).toBe("alert"));
    expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.wipeFailed"));
    expect(rows()).toHaveLength(3);
    expect(named("Wis", rows()[1]).hasAttribute("disabled")).toBe(false);
  });

  it("explains in a window when a ride cannot come back because its day is full", async () => {
    const { api } = await open({ ridesPerDay: 2 });
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    // Another device logs a ride on that day in the meantime.
    api.state.rides.push(rideOf(9, { planned_departure: "12:00", version: 900 }));

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(dialog()?.open).toBe(true));
    expect(dialog()?.querySelector("h2")?.textContent).toBe(t("rides.refused.dayFull.title"));
    expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)?.deleted).toBe(true);
  });
});

describe("the calendar of the rides", () => {
  const day = (name: string) => document.querySelector<HTMLButtonElement>(`.month-grid__day[aria-label="${name}"]`);

  it("shows this month, with how many rides each day has", async () => {
    await open();

    expect(document.querySelector(".month-grid__title")?.textContent).toBe("december 2026");
    expect(day("maandag 21 december 2026, 2 ritten")?.querySelector(".month-grid__detail")?.textContent).toBe("2");
    expect(day("zondag 20 december 2026, 1 rit")).not.toBeNull();
    expect(day("zaterdag 19 december 2026")).not.toBeNull();
  });

  it("offers no day before the first day of Turfer or after today", async () => {
    await open();

    expect(day("dinsdag 22 december 2026")?.disabled).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('[aria-label="Vorige maand"]')?.disabled).toBe(true);
  });

  it("shows the rides of a day that is picked, and all of them again on request", async () => {
    await open();
    day("zondag 20 december 2026, 1 rit")?.click();

    expect(titles()).toEqual(["70aLijn 70a Voorbeeldgem Kerk →naar Teststad Station"]);
    expect(document.querySelector(".month-grid__day--chosen")?.getAttribute("data-day")).toBe("2026-12-20");
    expect(texts(".card h2")).toEqual(["20 december 2026", "Kalender"]);

    named("Toon alle ritten").click();

    expect(titles()).toHaveLength(3);
    expect(texts(".card h2")).toEqual(["Alle ritten", "Kalender"]);
    expect(document.querySelector(".month-grid__day--chosen")).toBeNull();
  });

  it("says so when the day that is picked has no ride", async () => {
    await open();
    day("zaterdag 19 december 2026")?.click();

    expect(rows()).toEqual([]);
    expect(document.querySelector(".empty-state h2")?.textContent).toBe("Geen ritten op deze dag");
  });

  it("counts a day one less once a ride of it is wiped", async () => {
    await open();
    named("Wis", rows()[0]).click();

    await vi.waitFor(() => expect(day("maandag 21 december 2026, 1 rit")).not.toBeNull());
  });
});

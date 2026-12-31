// @vitest-environment happy-dom
// The screen of the rides at /app/rides: the list, the calendar, wiping a
// ride and bringing it back. The server is the played API; e2e/rides.spec.ts
// drives the same screen in real browsers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../apps/web/src/api.ts";
import { showRides } from "../../apps/web/src/rides.ts";
import { appAround, dialog, lines, named, network, rideOf, still, stops, t, texts, toast, today } from "./app-fixture.ts";
import { type PlayedOptions, playedApi, playedFetch } from "./played-api.ts";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// A screen wide enough for the list and the calendar side by side: the
// columns say so once they are in the page.
function wideScreen() {
  vi.spyOn(window, "getComputedStyle").mockReturnValue({ gridTemplateColumns: "416px 416px" } as CSSStyleDeclaration);
}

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
  // A delay that is not known is not a delay of 0: the real time on that
  // side is not known either. Shown as the planned time, the list said the
  // ride was on time there. Turfer never estimates.
  it("shows a real time as unknown where the delay is not known, never as on time", async () => {
    await open({
      rides: [
        rideOf(1, { departure_delay_min: 3, arrival_delay_min: null }),
        rideOf(2, { planned_departure: "09:00", planned_arrival: "09:10", departure_delay_min: null, arrival_delay_min: -2 }),
        rideOf(3, { planned_departure: "10:00", planned_arrival: "10:10", departure_delay_min: null, arrival_delay_min: null }),
        rideOf(4, { planned_departure: "11:00", planned_arrival: "11:10", departure_delay_min: 0, arrival_delay_min: null }),
      ],
    });

    expect(texts(".list-row__meta")).toEqual([
      // Nothing is known to differ from the plan: no real times at all.
      "11:00 tot 11:10 · 10 min · 2,1 km",
      "10:00 tot 10:10 · 10 min · 2,1 km",
      "09:00 tot 09:10 · echt ? tot 09:08 -2 (2 minuten te vroeg) · 10 min · 2,1 km",
      "07:42 tot 07:51 · echt 07:45 +3 (3 minuten te laat) tot ? · 9 min · 2,1 km",
    ]);
  });

  // As in the artefact (L9 of the UI review of 3.9a): a real time that
  // differs from the plan is red when late and blue when early, with its
  // delay after it; on time it is the time alone. The sign says it without
  // colour, and a screen reader hears words instead.
  it("shows a real time that differs from the plan in red or blue, with its delay", async () => {
    await open({ rides: [rideOf(1, { departure_delay_min: 0, arrival_delay_min: 4 }), rideOf(2, { planned_departure: "09:00", planned_arrival: "09:10", departure_delay_min: -1, arrival_delay_min: 1 })] });
    const real = (at: number) => [...(rows()[at]?.querySelectorAll(".real-time") ?? [])].map((time) => [time.className, time.textContent]);

    expect(real(0)).toEqual([
      ["real-time real-time--early", "08:59 -1 (1 minuut te vroeg)"],
      ["real-time real-time--late", "09:11 +1 (1 minuut te laat)"],
    ]);
    expect(real(1)).toEqual([
      ["real-time", "07:42"],
      ["real-time real-time--late", "07:55 +4 (4 minuten te laat)"],
    ]);
  });

  it("shows every ride, the latest first, with its line, stops, times and distance", async () => {
    await open({ lineColors: [{ line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false }] });

    expect(document.title).toBe("Turfer · ritten");
    expect(document.querySelector("h1")?.textContent).toBe("Ritten");
    expect(titles()).toEqual(["3Lijn 3 Teststad Station →naar Teststad Markt", "3Lijn 3 Teststad Station →naar Teststad Markt", "70aLijn 70a Voorbeeldgem Kerk →naar Teststad Station"]);
    expect(texts(".list-row__lead")).toEqual(["ma 21/12", "ma 21/12", "zo 20/12"]);
    expect(texts(".list-row__meta")).toEqual([
      "18:10 tot 18:20 · echt 18:13 +3 (3 minuten te laat) tot 18:25 +5 (5 minuten te laat) · 12 min · 2,1 km (omleiding) · voertuig 5512 · Druk",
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

  it("links to the other screens about the rides: statistics, payback, routes, stops, export", async () => {
    await open();

    expect(["Statistieken", "Terugverdienen", "Routes", "Haltes", "Export en import"].map((name) => named(name).getAttribute("href"))).toEqual([
      "/app/stats",
      "/app/payback",
      "/app/routes",
      "/app/stops",
      "/app/export",
    ]);
    // The stops come right after the routes.
    const links = [...(named("Routes").parentElement?.querySelectorAll("a") ?? [])].map((link) => link.textContent);
    expect(links.indexOf("Haltes")).toBe(links.indexOf("Routes") + 1);
  });

  it("gives each ride its return, its form and a way to wipe it", async () => {
    await open();
    const actions = [...(rows()[1]?.querySelectorAll(".list-row__actions > *") ?? [])];

    expect(actions.map((action) => [action.tagName, action.textContent, action.getAttribute("href")])).toEqual([
      ["A", "Terugrit", `/app/rides/new?return=${rides[1]?.id ?? ""}`],
      ["A", "Bewerk", `/app/rides/edit?id=${rides[1]?.id ?? ""}`],
      ["BUTTON", "Wis", null],
    ]);
    // A screen reader hears which ride each is for, by its day and its time,
    // which no other ride of the account shares; the words on show come
    // first (L7 of the UI review of 3.9a).
    expect(actions.map((action) => action.getAttribute("aria-label"))).toEqual([
      "Terugrit voor de rit van 21 december 2026 om 07:42",
      "Bewerk de rit van 21 december 2026 om 07:42",
      "Wis de rit van 21 december 2026 om 07:42",
    ]);
  });

  it("names a ride without a time of departure by its day and its stops", async () => {
    await open({ rides: [rideOf(1, { planned_departure: null, planned_arrival: null })] });

    expect(named("Wis", rows()[0]).getAttribute("aria-label")).toBe("Wis de rit van 21 december 2026, Teststad Station naar Teststad Markt");
  });

  // The empty list is a part of the card Alle ritten: its heading is one
  // level below the card's (L10 of the UI review of 3.9a). It offers the
  // way to the first ride itself, where its sentence names it (M4): on an
  // iPhone SE the main action stood 891 px below. The main action stays the
  // one primary button.
  it("says so while there is no ride yet, and offers the first one right there", async () => {
    await open({ rides: [] });

    expect(rows()).toEqual([]);
    expect(document.querySelector(".card .empty-state h3")?.textContent).toBe("Nog geen ritten");
    expect(document.querySelector(".empty-state h2")).toBeNull();
    const first = named("Nieuwe rit", document.querySelector(".empty-state") ?? undefined);
    expect(first.getAttribute("href")).toBe("/app/rides/new");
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

  // Signed out in another tab, or a session that ran out: not "unreachable"
  // but sign-in, also the next time a screen opens.
  it("offers to sign in when the server says the session is gone", async () => {
    const api = playedApi({ today, ...network, rides: structuredClone(rides) });
    const { app } = appAround(api);
    await showRides(app, still);
    expect(rows()).toHaveLength(3);

    api.state.signedIn = false;
    await showRides(app, still);

    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(document.querySelector("main")?.textContent).not.toContain("Je ritten konden niet geladen worden.");
    expect(rows()).toEqual([]);
  });

  it("offers to sign in when a ride cannot be wiped because the session is gone", async () => {
    const { api } = await open();
    api.state.signedIn = false;
    named("Wis", rows()[1]).click();

    await vi.waitFor(() => expect(named("Aanmelden met Google")).toBeTruthy());
    expect(toast()).toBeNull();
  });

  it("draws nothing once another screen is on show", async () => {
    const api = playedApi({ today, ...network, rides: structuredClone(rides) });
    const { app } = appAround(api);
    await showRides(app, () => false);

    expect(rows()).toEqual([]);
  });
});

describe("a long list of rides", () => {
  // Twelve rides, one a day, the latest on 21 December.
  const twelve = Array.from({ length: 12 }, (_, index) => rideOf(index + 1, { service_date: `2026-12-${String(21 - index).padStart(2, "0")}` }));
  const leads = () => texts(".list-row__lead").map((lead) => lead?.slice(-5));
  const position = () => document.querySelector(".pager p")?.textContent;

  it("shows five rides at a time on a phone, with a way to the next five and back", async () => {
    await open({ rides: structuredClone(twelve) });

    expect(leads()).toEqual(["21/12", "20/12", "19/12", "18/12", "17/12"]);
    expect(position()).toBe("1 tot 5 van 12");
    expect(document.querySelector(".section-header__count")?.textContent).toBe("12 ritten");
    expect(named("Vorige").hasAttribute("disabled")).toBe(true);

    named("Volgende").click();
    expect(leads()).toEqual(["16/12", "15/12", "14/12", "13/12", "12/12"]);
    expect(position()).toBe("6 tot 10 van 12");
    // The keyboard stays on the button that was used.
    expect(document.activeElement).toBe(named("Volgende"));

    named("Volgende").click();
    expect(leads()).toEqual(["11/12", "10/12"]);
    expect(position()).toBe("11 tot 12 van 12");
    expect(named("Volgende").hasAttribute("disabled")).toBe(true);
    // Nothing further: the keyboard goes to the way back.
    expect(document.activeElement).toBe(named("Vorige"));

    named("Vorige").click();
    expect(position()).toBe("6 tot 10 van 12");
  });

  it("shows eight at a time where the list and the calendar stand side by side", async () => {
    wideScreen();
    await open({ rides: structuredClone(twelve) });

    expect(leads()).toHaveLength(8);
    expect(position()).toBe("1 tot 8 van 12");
    named("Volgende").click();
    expect(leads()).toEqual(["13/12", "12/12", "11/12", "10/12"]);
  });

  it("has nothing to leaf through while the rides fit", async () => {
    await open({ rides: structuredClone(twelve.slice(0, 5)) });

    expect(document.querySelector(".pager")).toBeNull();
  });

  it("goes back a page when the last ride of a page is wiped", async () => {
    await open({ rides: structuredClone(twelve.slice(0, 6)) });
    named("Volgende").click();
    expect(leads()).toEqual(["16/12"]);

    named("Wis").click();

    await vi.waitFor(() => expect(leads()).toHaveLength(5));
    expect(document.querySelector(".pager")).toBeNull();
  });

  it("starts at the first rides again when a day is picked", async () => {
    await open({ rides: structuredClone(twelve) });
    named("Volgende").click();
    document.querySelector<HTMLButtonElement>('.month-grid__day[data-day="2026-12-20"]')?.click();

    expect(leads()).toEqual(["20/12"]);
    named("Toon alle ritten").click();
    expect(position()).toBe("1 tot 5 van 12");
  });

  // Wide screens (wish (d), Beslissingen 2026-12-30): where three columns fit,
  // a third card shows the month the calendar shows, in four tiles worked
  // out as Statistieken works them out, with a link there. Where two fit, or
  // one, nothing more: a laptop and a phone show what they did.
  describe("the month beside the list", () => {
    const threeColumns = () => vi.spyOn(window, "getComputedStyle").mockReturnValue({ gridTemplateColumns: "416px 416px 416px" } as CSSStyleDeclaration);
    const month = () => [...document.querySelectorAll<HTMLElement>("main .card")].find((card) => card.querySelector(".tile-grid--two") || card.textContent?.includes("Geen ritten in"));
    const tiles = () => [...(month()?.querySelectorAll(".tile") ?? [])].map((tile) => [tile.querySelector(".tile__label")?.textContent, tile.querySelector(".tile__value")?.textContent]);

    it("shows the month of the calendar in four tiles where three columns fit", async () => {
      threeColumns();
      await open();

      expect(month()?.querySelector(".section-header h2")?.textContent).toBe("december 2026");
      expect(tiles()).toEqual([
        ["Ritten", "3"],
        ["Totale reistijd", "47 min"],
        ["Totale afstand", "12,6 km"],
        ["Op tijd", "0%"],
      ]);
      const more = month()?.querySelector("a");
      expect([more?.textContent, more?.getAttribute("href")]).toEqual(["Alle cijfers in Statistieken", "/app/stats"]);
    });

    // Rides in two months with other totals, so that each month counts its
    // own rides only (CodeRabbit on #106).
    it("follows the month the calendar shows, counts its own rides only, and says so when it has none", async () => {
      threeColumns();
      const day = "2027-02-10";
      const twoMonths = [
        rideOf(1, { service_date: "2026-12-20", planned_departure: "17:05", planned_arrival: "17:31", distance_m: 8400, departure_delay_min: 3, arrival_delay_min: 4 }),
        rideOf(2, { service_date: "2026-12-21", planned_departure: "07:00", planned_arrival: "07:10", distance_m: 2000, departure_delay_min: 0, arrival_delay_min: 0 }),
        rideOf(3, { service_date: "2027-01-12", planned_departure: "10:00", planned_arrival: "10:20", distance_m: 5200, departure_delay_min: 0, arrival_delay_min: 0 }),
      ];
      const api = playedApi({ today: day, ...network, rides: twoMonths });
      const { app } = appAround(api, { day });
      await showRides(app, still);
      const title = () => month()?.querySelector(".section-header h2")?.textContent;
      const back = () => document.querySelector<HTMLButtonElement>('[aria-label="Vorige maand"]')?.click();
      expect(title()).toBe("februari 2027");
      expect(month()?.querySelector(".tile")).toBeNull();
      expect(month()?.textContent).toContain("Geen ritten in februari 2027.");

      back();
      await vi.waitFor(() => expect(title()).toBe("januari 2027"));
      expect(tiles()).toEqual([
        ["Ritten", "1"],
        ["Totale reistijd", "20 min"],
        ["Totale afstand", "5,2 km"],
        ["Op tijd", "100%"],
      ]);

      back();
      await vi.waitFor(() => expect(title()).toBe("december 2026"));
      expect(tiles()).toEqual([
        ["Ritten", "2"],
        // 27 and 10 minutes: Statistieken counts the real times.
        ["Totale reistijd", "37 min"],
        ["Totale afstand", "10,4 km"],
        ["Op tijd", "50%"],
      ]);
    });

    // The link to Statistieken is a new element when the month is drawn
    // anew, as after a write of another screen: the keyboard stays on it
    // (CodeRabbit on #106).
    it("keeps the keyboard on the link to Statistieken when the month is drawn anew", async () => {
      threeColumns();
      const { api, app } = await open();
      const more = () => [...document.querySelectorAll<HTMLAnchorElement>("main a")].find((link) => link.textContent === "Alle cijfers in Statistieken");
      more()?.focus();
      const before = more();
      Object.assign(api.state.lines[0] ?? {}, { version: 950 });
      await app.client.load();

      expect(more()).not.toBe(before);
      expect(document.activeElement).toBe(more());
    });

    // From three columns to two the list keeps eight rides a part: it stays
    // on the part on show, with the keyboard where it was; only the month
    // goes (CodeRabbit on #106).
    it("keeps the part of the list and the keyboard where only the month beside it comes or goes", async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      let resized: (() => void) | undefined;
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: () => void) {
            resized = callback;
          }
          observe() {
            return undefined;
          }
          disconnect() {
            return undefined;
          }
        },
      );
      const tracks = threeColumns();
      const twelve = Array.from({ length: 12 }, (_, index) => rideOf(index + 1, { service_date: `2026-12-${String(21 - index).padStart(2, "0")}` }));
      await open({ rides: twelve });
      const position = () => document.querySelector(".pager p")?.textContent;
      named("Volgende").click();
      expect(position()).toBe("9 tot 12 van 12");
      const on = document.activeElement;
      expect(on).toBe(named("Vorige"));

      tracks.mockReturnValue({ gridTemplateColumns: "616px 616px" } as CSSStyleDeclaration);
      resized?.();
      await frame();

      expect(month()).toBeUndefined();
      expect(position()).toBe("9 tot 12 van 12");
      expect(document.activeElement).toBe(on);
      expect(on?.isConnected).toBe(true);
    });

    it("counts a ride wiped from the list no more", async () => {
      threeColumns();
      await open();
      named("Wis", rows()[0]).click();

      await vi.waitFor(() => expect(tiles()[0]).toEqual(["Ritten", "2"]));
    });

    it("shows nothing more where two columns fit, or one", async () => {
      wideScreen();
      await open();
      expect(month()).toBeUndefined();

      document.body.replaceChildren();
      vi.restoreAllMocks();
      await open();
      expect(month()).toBeUndefined();
    });
  });

  it("shows the month before in the calendar only where there is room beside the list", async () => {
    const months = () => texts(".month-grid__title");
    await open();
    expect(months()).toEqual(["december 2026"]);

    document.body.replaceChildren();
    wideScreen();
    await open();
    expect(months()).toEqual(["december 2026", "november 2026"]);
  });
});

describe("the product of a ride", () => {
  const pass = { id: rideOf(40).id, kind: "own" as const, name: "Winterpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2027-02-28", minimum_rides: 10, version: 30, deleted: false };

  it("shows in the list, also when the product was wiped since", async () => {
    await open({ rides: [rideOf(1, { wallet_item_id: pass.id })], wallet: [{ ...pass, deleted: true }] });

    expect(texts(".list-row__meta")).toEqual(["07:42 tot 07:51 · 9 min · 2,1 km · Winterpas"]);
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
    // Neutral: a wipe is no good news, only a fact that can still be undone.
    expect(toast()?.className).not.toContain("toast--success");
    expect(toast()?.querySelector(".toast__mark")).toBeNull();
  });

  // H1 of the UI review of 3.9a: after Wis the keyboard fell to the page,
  // and the undo was some 29 presses of Tab away, gone after its time. With
  // the keyboard the wipe could not be undone, and a wiped ride lost its
  // note for good.
  describe("with the keyboard", () => {
    // A key on a focused button clicks it without a pointer: detail 0.
    const press = (control: HTMLElement) => {
      control.focus();
      control.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    };
    const undoButton = () => named("Ongedaan maken", toast() ?? document);

    it("puts the keyboard on the undo, which says what it undoes", async () => {
      await open();
      press(named("Wis", rows()[1]));

      await vi.waitFor(() => expect(document.activeElement).toBe(undoButton()));
      expect(document.getElementById(undoButton().getAttribute("aria-describedby") ?? "")?.textContent).toBe("Rit gewist");
    });

    it("goes to Wis of the ride that takes its place when the message is closed", async () => {
      await open();
      press(named("Wis", rows()[1]));
      await vi.waitFor(() => expect(document.activeElement).toBe(undoButton()));

      toast()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

      expect(rows()).toHaveLength(2);
      expect(document.activeElement).toBe(named("Wis", rows()[1]));
    });

    it("goes to Wis of the ride before when the last ride is wiped, and to the heading of the list when none is left", async () => {
      await open({ rides: [structuredClone(rides[0]!), structuredClone(rides[1]!)] });
      press(named("Wis", rows()[1]));
      await vi.waitFor(() => expect(rows()).toHaveLength(1));
      toast()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(document.activeElement).toBe(named("Wis", rows()[0]));

      press(named("Wis", rows()[0]));
      await vi.waitFor(() => expect(rows()).toHaveLength(0));
      toast()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(document.activeElement?.textContent).toBe("Alle ritten");
    });

    it("puts the keyboard on Wis of the ride that came back after the undo", async () => {
      await open();
      const id = rides[1]?.id ?? "";
      press(named("Wis", rows()[1]));
      await vi.waitFor(() => expect(document.activeElement).toBe(undoButton()));

      press(undoButton());

      await vi.waitFor(() => expect(rows()).toHaveLength(3));
      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit teruggezet"));
      const back = rows().find((each) => each.querySelector(`a[href$="id=${id}"]`));
      expect(document.activeElement).toBe(named("Wis", back));
    });

    // The visitor may go on while the wipe is on its way, as into the
    // calendar or the menu of the header: the message that comes then takes
    // the keyboard from nobody (review of Codex on #104).
    it("leaves the keyboard where the visitor put it while the wipe was on its way", async () => {
      const { api } = await open();
      const held: (() => void)[] = [];
      api.hooks.wait = (request) => (request.method === "DELETE" ? new Promise<void>((resolve) => held.push(resolve)) : undefined);
      press(named("Wis", rows()[1]));
      await vi.waitFor(() => expect(held).toHaveLength(1));
      const elsewhere = named("Statistieken");
      elsewhere.focus();
      held[0]?.();

      await vi.waitFor(() => expect(rows()).toHaveLength(2));
      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
      expect(document.activeElement).toBe(elsewhere);
    });

    // The same while an undo is on its way: the visitor who went on, into
    // the header or onto another ride, keeps the keyboard there (CodeRabbit
    // on #104).
    it.each([
      ["the header", () => named("Statistieken")],
      ["another ride", () => named("Bewerk", rows()[0])],
    ])("leaves the keyboard where the visitor put it while an undo was on its way: %s", async (_where, elsewhereOf) => {
      const { api } = await open();
      press(named("Wis", rows()[1]));
      await vi.waitFor(() => expect(document.activeElement).toBe(undoButton()));
      const held: (() => void)[] = [];
      api.hooks.wait = (request) => (request.method === "PUT" ? new Promise<void>((resolve) => held.push(resolve)) : undefined);
      press(undoButton());
      await vi.waitFor(() => expect(held).toHaveLength(1));
      const elsewhere = elsewhereOf();
      elsewhere.focus();
      held[0]?.();

      await vi.waitFor(() => expect(rows()).toHaveLength(3));
      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit teruggezet"));
      expect(document.activeElement?.textContent).toBe(elsewhere.textContent);
      expect(document.activeElement?.getAttribute("href") ?? null).toBe(elsewhere.getAttribute("href"));
    });

    // Two wipes from the keyboard on their way at once: the second message
    // never takes the keyboard from the first, and closing either brings the
    // keyboard back to the list (CodeRabbit on #104).
    it("brings the keyboard back to the list after two wipes that were on their way at once", async () => {
      const { api } = await open();
      const held: (() => void)[] = [];
      api.hooks.wait = (request) => (request.method === "DELETE" ? new Promise<void>((resolve) => held.push(resolve)) : undefined);
      press(named("Wis", rows()[0]));
      press(named("Wis", rows()[2]));
      await vi.waitFor(() => expect(held).toHaveLength(2));
      held[0]?.();
      await vi.waitFor(() => expect(document.activeElement).toBe(undoButton()));
      held[1]?.();
      await vi.waitFor(() => expect(rows()).toHaveLength(1));
      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 ritten gewist"));
      // The message that counts both takes the keyboard from the one before.
      expect(document.activeElement).toBe(undoButton());

      toast()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(document.activeElement).toBe(named("Wis", rows()[0]));
    });

    // With the last ride gone, the keyboard lands on the heading of the list.
    // The list may be drawn anew while the undo has the keyboard, as when a
    // phone turns: closing the message finds the new heading (Codex on #104).
    it("goes back to the heading of the list after the last ride, also when the list was drawn anew meanwhile", async () => {
      const { api, app } = await open({ rides: [structuredClone(rides[0]!)] });
      press(named("Wis", rows()[0]));
      await vi.waitFor(() => expect(document.activeElement).toBe(undoButton()));
      Object.assign(api.state.lines[0] ?? {}, { version: 950 });
      await app.client.load();

      toast()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(document.activeElement?.tagName).toBe("H2");
      expect(document.activeElement?.textContent).toBe("Alle ritten");
      expect(document.activeElement?.isConnected).toBe(true);
    });

    // The row the keyboard would go back to may be gone by the time the
    // message closes, as wiped on another device: the keyboard goes to the
    // row that took its place (CodeRabbit on #104).
    it("goes back to the row that took the place of the one it would have gone back to", async () => {
      const { api, app } = await open();
      press(named("Wis", rows()[0]));
      await vi.waitFor(() => expect(document.activeElement).toBe(undoButton()));
      const gone = api.state.rides.find((ride) => ride.id === rides[1]?.id);
      Object.assign(gone ?? {}, { deleted: true, version: 900 });
      await app.client.load();
      await vi.waitFor(() => expect(rows()).toHaveLength(1));

      toast()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(document.activeElement).toBe(named("Wis", rows()[0]));
    });

    it("leaves the message where it is after a wipe with a pointer", async () => {
      await open();
      named("Wis", rows()[1]).dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));

      await vi.waitFor(() => expect(rows()).toHaveLength(2));
      expect(toast()).toBeTruthy();
      expect(toast()?.contains(document.activeElement)).toBe(false);
    });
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

  // The answer to a wipe may come after the visitor went to another screen.
  // The ride is wiped, but its message and its undo belong to the list they
  // left: nothing of it shows on the screen they are on.
  it("shows nothing of a wipe or an undo to someone who went elsewhere meanwhile", async () => {
    let onShow = true;
    const api = playedApi({ today, ...network, rides: structuredClone(rides) });
    const { app } = appAround(api);
    await showRides(app, () => onShow);
    named("Wis", rows()[1]).click();
    onShow = false;

    await vi.waitFor(() => expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)?.deleted).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(toast()).toBeNull();
    expect(rows()).toHaveLength(3);

    // The same for an undo that is answered late, also when it is refused.
    onShow = true;
    await showRides(app, () => onShow);
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
    api.hooks.before = (request) => (request.method === "PUT" ? { status: 409, body: { code: "ride_day_full" } } : undefined);
    named("Ongedaan maken", toast() ?? document).click();
    onShow = false;
    await vi.waitFor(() => expect(api.calls.at(-1)?.method).toBe("PUT"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(dialog()).toBeNull();
    // The message of the wipe went when its undo was used; no new one came.
    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist");
    expect(toast()?.className).not.toContain("toast--shown");
  });

  // The rest of the same rule: an undo that worked, and a wipe that failed,
  // say nothing on the screen the visitor went to.
  it("shows nothing of an undo that worked, or of a wipe that failed, to someone who went elsewhere meanwhile", async () => {
    let onShow = true;
    const api = playedApi({ today, ...network, rides: structuredClone(rides) });
    const { app } = appAround(api);
    await showRides(app, () => onShow);
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
    named("Ongedaan maken", toast() ?? document).click();
    onShow = false;
    await vi.waitFor(() => expect(api.state.rides.every((ride) => !ride.deleted)).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(toast()?.className).not.toContain("toast--shown");
    expect(rows()).toHaveLength(2);

    onShow = true;
    await showRides(app, () => onShow);
    for (const answer of ["offline", { status: 401, body: { code: "unauthenticated" } }] as const) {
      api.hooks.before = (request) => (request.method === "DELETE" ? answer : undefined);
      named("Wis", rows()[0]).click();
      onShow = false;
      await vi.waitFor(() => expect(api.calls.at(-1)?.method).toBe("DELETE"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(document.querySelector(".toast--shown")).toBeNull();
      // Still the list, with the ride: no sign-in screen over it.
      expect(rows()).toHaveLength(3);
      expect(document.querySelector("main")?.textContent).not.toContain("Aanmelden met Google");
      onShow = true;
    }
  });

  // The ride changed on another device after the list loaded: a wipe on the
  // version this list saw is refused, for good, until the list is loaded
  // again. It says so in its own words and loads the list.
  it("says that another device changed the ride, and loads the list again", async () => {
    const { api } = await open();
    const other = api.state.rides.find((ride) => ride.id === rides[1]?.id);
    if (other) Object.assign(other, { note: "Elders gewijzigd", version: 500 });
    api.state.rides.push(rideOf(9, { service_date: "2026-12-19", version: 501 }));
    named("Wis", rows()[1]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.wipeConflict")));
    await vi.waitFor(() => expect(rows()).toHaveLength(4));
    expect(texts(".list-row__meta").join(" ")).toContain("Elders gewijzigd");
    expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)?.deleted).toBe(false);

    // The next wipe goes on the version the list now shows.
    const changed = rows().find((row) => row.textContent?.includes("Elders gewijzigd"));
    named("Wis", changed).click();
    await vi.waitFor(() => expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)?.deleted).toBe(true));
    expect(api.calls.at(-1)?.url).toBe(`/v1/rides/${rides[1]?.id ?? ""}?base_version=500`);
  });

  // A ride that is gone on the server altogether gets the same words, and
  // the list loads again.
  it("says the same, and loads the list again, when the ride is not found", async () => {
    const { api } = await open();
    api.hooks.before = (request) => (request.method === "DELETE" ? { status: 404, body: { code: "not_found" } } : undefined);
    api.state.rides.push(rideOf(9, { service_date: "2026-12-19", version: 501 }));
    named("Wis", rows()[1]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.wipeConflict")));
    await vi.waitFor(() => expect(rows()).toHaveLength(4));
  });

  // The message says that the list was loaded again only once it was: it
  // waits for the list, and has other words when the list cannot be loaded.
  it("says that the rides were loaded again only once they were", async () => {
    const { api } = await open();
    const other = api.state.rides.find((ride) => ride.id === rides[1]?.id);
    if (other) Object.assign(other, { note: "Elders gewijzigd", version: 500 });
    const { promise, resolve } = Promise.withResolvers<void>();
    let reading = false;
    api.hooks.wait = (request) => {
      if (!request.url.startsWith("/v1/changes")) return undefined;
      reading = true;
      return promise;
    };
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(reading).toBe(true));
    await new Promise((settle) => setTimeout(settle, 20));
    expect(toast()).toBeNull();

    resolve();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.wipeConflict")));
    expect(texts(".list-row__meta").join(" ")).toContain("Elders gewijzigd");
  });

  it("says that the rides could not be loaded again when they could not, and keeps the list", async () => {
    const { api } = await open();
    const other = api.state.rides.find((ride) => ride.id === rides[1]?.id);
    if (other) Object.assign(other, { note: "Elders gewijzigd", version: 500 });
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    named("Wis", rows()[1]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.wipeConflictNotLoaded")));
    expect(toast()?.getAttribute("role")).toBe("alert");
    expect(rows()).toHaveLength(3);
    expect(texts(".list-row__meta").join(" ")).not.toContain("Elders gewijzigd");
    expect(named("Wis", rows()[1]).hasAttribute("disabled")).toBe(false);
  });

  // The list that loads again after such a refusal belongs to the list too:
  // someone who went elsewhere meanwhile sees nothing of it.
  it.each([
    ["the rides", undefined],
    ["a refusal for a session that is gone", { status: 401, body: { code: "unauthenticated" } }],
  ] as const)("draws nothing of the list loaded again when %s comes after the visitor left", async (_name, instead) => {
    let onShow = true;
    const api = playedApi({ today, ...network, rides: structuredClone(rides) });
    const { app } = appAround(api);
    await showRides(app, () => onShow);
    const other = api.state.rides.find((ride) => ride.id === rides[1]?.id);
    if (other) Object.assign(other, { note: "Elders gewijzigd", version: 500 });
    const { promise, resolve } = Promise.withResolvers<void>();
    let reading = false;
    api.hooks.wait = (request) => {
      if (!request.url.startsWith("/v1/changes")) return undefined;
      reading = true;
      return promise;
    };
    if (instead) api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? instead : undefined);
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(reading).toBe(true));

    onShow = false;
    resolve();
    await new Promise((settle) => setTimeout(settle, 20));

    expect(texts(".list-row__meta").join(" ")).not.toContain("Elders gewijzigd");
    expect(rows()).toHaveLength(3);
    expect(document.querySelector("main")?.textContent).not.toContain("Aanmelden met Google");
    expect(toast()).toBeNull();
  });

  it("offers to sign in when a ride cannot come back because the session is gone", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    api.state.signedIn = false;

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(named("Aanmelden met Google")).toBeTruthy());
    expect(rows()).toEqual([]);
    expect(toast()).toBeNull();
  });

  // Rule 7: a wipe without an answer may have come through. It is "not
  // sure", never "not wiped" (3.9b, choice 6), and its message offers the
  // same wipe again: the same wipe gets the same tombstone, and its undo.
  it("says that it does not know whether the ride is wiped when the server does not answer, and offers the same wipe again", async () => {
    const { api } = await open();
    api.hooks.before = (request) => (request.method === "DELETE" ? "offline" : undefined);
    named("Wis", rows()[1]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.wipeUnknown")));
    expect(toast()?.className).toContain("toast--warning");
    expect(rows()).toHaveLength(3);
    expect(named("Wis", rows()[1]).hasAttribute("disabled")).toBe(false);

    delete api.hooks.before;
    named("Opnieuw proberen", toast() ?? document).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
    expect(rows()).toHaveLength(2);
  });

  // Once the same wipe went through, "not sure" is untrue: it never comes
  // back, also not once the message of the wipe is gone, and also when the
  // wipe was tried again with its own button in the list.
  it("never brings the message that it was not sure back once the same wipe went through", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { api } = await open();
      api.hooks.before = (request) => (request.method === "DELETE" ? "offline" : undefined);
      named("Wis", rows()[1]).click();
      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.wipeUnknown")));
      delete api.hooks.before;
      named("Wis", rows()[1]).click();
      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));

      vi.advanceTimersByTime(8_000);

      expect(document.querySelector(".toast--shown")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // One wipe of a row at a time: a try from its message while one from its
  // button is on its way would answer out of order (Codex on #94).
  it("sends one wipe of a ride at a time, also when it is tried from its button and its message", async () => {
    const { api } = await open();
    api.hooks.before = (request) => (request.method === "DELETE" ? "offline" : undefined);
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.wipeUnknown")));
    delete api.hooks.before;
    const held = Promise.withResolvers<void>();
    let arrived = 0;
    api.hooks.wait = (request) => {
      if (request.method !== "DELETE") return undefined;
      arrived++;
      return held.promise;
    };
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(arrived).toBe(1));

    named("Opnieuw proberen", toast() ?? document).click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(arrived).toBe(1);
    delete api.hooks.wait;
    held.resolve();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
    expect(api.calls.filter((call) => call.method === "DELETE")).toHaveLength(2);
  });

  it("brings back a ride whose wipe came through without an answer, once the wipe is tried again", async () => {
    const { api } = await open();
    api.hooks.after = (request) => (request.method === "DELETE" ? "offline" : undefined);
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.wipeUnknown")));
    expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)?.deleted).toBe(true);

    delete api.hooks.after;
    named("Opnieuw proberen", toast() ?? document).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit teruggezet"));
    expect(api.state.rides.filter((ride) => !ride.deleted)).toHaveLength(3);
  });

  // No screen shows wiped rides: an undo that failed and could not be tried
  // again left the ride to be typed over. The message of the failure stays
  // until it is closed, and offers the same undo once more.
  it("offers to try an undo again when it got no answer, and brings the same ride back then", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const tombstone = api.state.rides.find((ride) => ride.id === rides[1]?.id);
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.undoUnknown")));
    // No answer says nothing: the ride may be back. Not sure is orange
    // (3.9b, choice 4).
    expect(toast()?.className).toContain("toast--warning");
    expect(toast()?.querySelector(".toast__text")?.textContent).toContain("Het is niet zeker of de rit teruggezet is");
    expect(rows()).toHaveLength(2);

    // Still no answer: the offer is there again.
    named("Opnieuw proberen", toast() ?? document).click();
    await vi.waitFor(() => expect(api.calls.filter((call) => call.method === "PUT")).toHaveLength(2));
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.undoUnknown")));

    delete api.hooks.before;
    named("Opnieuw proberen", toast() ?? document).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(3));
    expect(api.calls.filter((call) => call.method === "PUT").map((call) => [call.url, (call.body as { base_version: number }).base_version])).toEqual(
      Array.from({ length: 3 }, () => [`/v1/rides/${rides[1]?.id ?? ""}`, tombstone?.version]),
    );
    expect(api.state.rides).toHaveLength(3);
    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit teruggezet");
  });

  // The server brought the ride back and its answer got lost. The same undo
  // again gets the same answer: the ride is there once.
  it("brings the ride back once when the answer to an undo got lost and it is tried again", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    api.hooks.after = (request) => (request.method === "PUT" ? "offline" : undefined);
    named("Ongedaan maken", toast() ?? document).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.undoUnknown")));
    expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)?.deleted).toBe(false);

    delete api.hooks.after;
    named("Opnieuw proberen", toast() ?? document).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(3));
    expect(api.state.rides.filter((ride) => !ride.deleted)).toHaveLength(3);
  });

  // Rule 9: a refusal for good can never go through, so the same undo is
  // not offered again: the offer would be a lie (3.9b, outcome.ts). Before,
  // every refusal offered it.
  it("offers no other try when the server refuses an undo for good", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    api.hooks.before = (request) => (request.method === "PUT" ? { status: 400, body: { code: "validation_failed" } } : undefined);
    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.undoRefused")));
    expect(toast()?.className).toContain("toast--error");
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
  });

  // Rule 9 of the client: a ride comes back only on a live line and live
  // stops. Once another device wiped one (since step 3.9 the list of routes
  // can), the undo can never succeed: the list loads again and says so,
  // without another try.
  it("says that a ride cannot come back once its line or a stop is wiped, without another try", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const wiped = api.state.rides.find((ride) => ride.id === rides[1]?.id)!;
    Object.assign(api.state.stops.find((stop) => stop.id === wiped.to_stop_id)!, { deleted: true, version: 900 });
    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("De rit is niet teruggezet: haar lijn of een halte is intussen gewist. Je ritten zijn opnieuw geladen."));
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
    expect(rows()).toHaveLength(2);
  });

  // Another device brought the ride back, and changed it: the undo on the
  // version of the tombstone stays refused, however often it is tried. The
  // list loads again and shows the ride as it is.
  it("loads the list again when another device changed the wiped ride, and says so", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const back = api.state.rides.find((ride) => ride.id === rides[1]?.id);
    if (back) Object.assign(back, { deleted: false, note: "Elders teruggezet", version: 900 });
    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.undoConflict")));
    expect(rows()).toHaveLength(3);
    expect(document.querySelector("main")?.textContent).toContain("Elders teruggezet");
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
  });

  // Codex on #77: a read that overtook the answer to the wipe brought the
  // ride back, as another device restored and changed it. The undo writes
  // on the version of its own wipe, so the server refuses it and the other
  // device's change stays: it is never written over with this list's copy.
  it("keeps its undo on the version of its own wipe when a newer ride came in before the answer", async () => {
    const { api, app } = await open();
    let release = () => {};
    api.hooks.answered = (request) => (request.method === "DELETE" ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)?.deleted).toBe(true));
    const back = api.state.rides.find((ride) => ride.id === rides[1]?.id)!;
    const wipedAt = back.version;
    Object.assign(back, { deleted: false, note: "Elders teruggezet", version: 900 });
    await app.client.load();
    delete api.hooks.answered;
    release();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.undoConflict")));
    expect(api.calls.filter((call) => call.method === "PUT").at(-1)?.body).toMatchObject({ base_version: wipedAt });
    expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)).toMatchObject({ note: "Elders teruggezet", version: 900, deleted: false });
  });

  // build.ts: the server runs a newer build and answered the wipe in a shape
  // this page cannot read. The ride is wiped: the list says to load the page
  // anew, never that the ride was not wiped.
  it("never says a ride was not wiped when the server answered in a shape the page cannot read", async () => {
    const api = playedApi({ today, ...network, rides: structuredClone(rides) });
    const { app } = appAround(api);
    await showRides({ ...app, client: createClient(playedFetch(api), () => true) }, still);
    api.hooks.after = (request) => (request.method === "DELETE" ? { status: 200, body: { shape: "of a newer build" } } : undefined);

    named("Wis", rows()[1]).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("app.outdated")));
    expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)?.deleted).toBe(true);
  });

  it("offers to sign in, and says nothing more, when the session is gone by the time the list loads again after such an undo", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const back = api.state.rides.find((ride) => ride.id === rides[1]?.id);
    if (back) Object.assign(back, { deleted: false, note: "Elders teruggezet", version: 900 });
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? { status: 401, body: { code: "unauthenticated" } } : undefined);
    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(named("Aanmelden met Google")).toBeTruthy());
    await new Promise((settle) => setTimeout(settle, 20));
    expect(toast()).toBeNull();
  });

  it("says that the rides could not be loaded again after such an undo when they could not", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const back = api.state.rides.find((ride) => ride.id === rides[1]?.id);
    if (back) Object.assign(back, { deleted: false, note: "Elders teruggezet", version: 900 });
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.undoConflictNotLoaded")));
    expect(rows()).toHaveLength(2);
  });

  it("explains in a window when a ride cannot come back because its day is full", async () => {
    const { api } = await open({ settings: { rides_per_day: 2 } });
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    // Another device logs a ride on that day in the meantime.
    api.state.rides.push(rideOf(9, { planned_departure: "12:00", version: 900 }));

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(dialog()?.open).toBe(true));
    expect(dialog()?.querySelector("h2")?.textContent).toBe(t("rides.refused.dayFull.title"));
    expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)?.deleted).toBe(true);

    // The day may get room again: once the window is closed, the message
    // offers the same undo, which brings the ride back, with its note
    // (3.9b, choice 7).
    named(t("rides.refused.close"), dialog() ?? document).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe(t("rides.undoNotNow")));
    api.handle({ method: "DELETE", url: `/v1/rides/${rideOf(9).id}?base_version=900` });
    named("Opnieuw proberen", toast() ?? document).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit teruggezet"));
    expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)?.deleted).toBe(false);
  });
});

// Who tidies up wipes more rides in a row. A wipe while the message of the
// last one still stands counts along, and one undo brings them all back, in
// the reverse order (Beslissingen, 2026-12-27).
describe("wiping more rides in a row", () => {
  it("undoes them together, the last one first", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 ritten gewist"));
    expect(document.querySelectorAll(".toast")).toHaveLength(1);
    expect(rows()).toHaveLength(1);

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 ritten teruggezet"));
    expect(rows()).toHaveLength(3);
    const puts = api.calls.filter((call) => call.method === "PUT").map((call) => call.url);
    expect(puts).toEqual([`/v1/rides/${rides[2]?.id ?? ""}`, `/v1/rides/${rides[1]?.id ?? ""}`]);
  });

  it("starts anew once the message of the last wipe is gone", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { api } = await open();
      named("Wis", rows()[1]).click();
      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
      vi.advanceTimersByTime(8_000);
      named("Wis", rows()[0]).click();
      await vi.waitFor(() => expect(toast()?.className).toContain("toast--shown"));
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist");

      named("Ongedaan maken", toast() ?? document).click();
      await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit teruggezet"));
      expect(api.calls.filter((call) => call.method === "PUT").map((call) => call.url)).toEqual([`/v1/rides/${rides[2]?.id ?? ""}`]);
    } finally {
      vi.useRealTimers();
    }
  });

  // Part of an undo may fail. The message says how many came back, and
  // offers again only those that did not, where they may still come back.
  it("says how many came back when not all did, and offers the others again", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 ritten gewist"));
    const late = rides[1]?.id ?? "";
    api.hooks.before = (request) => (request.method === "PUT" && request.url.endsWith(late) ? "offline" : undefined);

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("1 rit teruggezet. Niet zeker voor 1 rit: er kwam geen antwoord. Probeer het opnieuw."));
    expect(toast()?.className).toContain("toast--warning");
    expect(rows()).toHaveLength(2);

    delete api.hooks.before;
    named("Opnieuw proberen", toast() ?? document).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit teruggezet"));
    expect(rows()).toHaveLength(3);
    expect(api.calls.filter((call) => call.method === "PUT" && call.url.endsWith(rides[2]?.id ?? "-")).length).toBe(1);
  });

  // Each ride is said for what happened to it: one that another device was
  // first with is not back, one without an answer may be (Codex on #94).
  it("says of each ride why it did not come back, and offers again only the one that may", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 ritten gewist"));
    const elsewhere = api.state.rides.find((ride) => ride.id === rides[2]?.id)!;
    Object.assign(elsewhere, { deleted: false, note: "Elders teruggezet", version: elsewhere.version + 500 });
    const late = rides[1]?.id ?? "";
    api.hooks.before = (request) => (request.method === "PUT" && request.url.endsWith(late) ? "offline" : undefined);

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() =>
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe(
        "Niet teruggezet: 1 rit op een ander toestel gewijzigd. Niet zeker voor 1 rit: er kwam geen antwoord. Probeer het opnieuw. Je ritten zijn opnieuw geladen.",
      ),
    );
    delete api.hooks.before;
    named("Opnieuw proberen", toast() ?? document).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit teruggezet"));
    expect(api.calls.filter((call) => call.method === "PUT" && call.url.endsWith(rides[2]?.id ?? "-"))).toHaveLength(1);
  });

  // A ride whose line or stop is wiped elsewhere waits for nothing in this
  // undo: the other ride cannot bring that line back. It is said as not
  // back, and not offered again, also beside a ride without an answer
  // (Codex on #94).
  it("says a ride is not back once its stop is wiped elsewhere, also beside a ride without an answer", async () => {
    // A stop of its own, so that the other ride can still come back.
    const { api } = await open({ rides: structuredClone(rides).map((ride) => (ride.id === rides[1]?.id ? { ...ride, to_stop_id: stops.church.id } : ride)) });
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 ritten gewist"));
    const [late, gone] = [rides[2]?.id ?? "", rides[1]?.id ?? ""];
    const wiped = api.state.rides.find((ride) => ride.id === gone)!;
    Object.assign(api.state.stops.find((stop) => stop.id === wiped.to_stop_id)!, { deleted: true, version: 900 });
    api.hooks.before = (request) => (request.method === "PUT" && request.url.endsWith(late) ? "offline" : undefined);

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() =>
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe(
        "Niet teruggezet: 1 rit met een gewiste lijn of halte. Niet zeker voor 1 rit: er kwam geen antwoord. Probeer het opnieuw. Je ritten zijn opnieuw geladen.",
      ),
    );
    delete api.hooks.before;
    named("Opnieuw proberen", toast() ?? document).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit teruggezet"));
    expect(api.calls.filter((call) => call.method === "PUT" && call.url.endsWith(gone))).toHaveLength(1);
  });

  // The next try, too, brings the last one back first: with room for one
  // ride, that is the ride wiped last (Codex on #94).
  it("offers the rides again in the order they were wiped, the last one first", async () => {
    const { api } = await open({ settings: { rides_per_day: 2 } });
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 ritten gewist"));
    // Another device fills the day meanwhile.
    api.state.rides.push(rideOf(8, { planned_departure: "12:00", version: 900 }), rideOf(9, { planned_departure: "13:00", version: 901 }));
    named("Ongedaan maken", toast() ?? document).click();
    await vi.waitFor(() => expect(dialog()?.open).toBe(true));
    named(t("rides.refused.close"), dialog() ?? document).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Niet teruggezet: 2 ritten zonder plaats. Probeer het opnieuw."));
    // Room for one.
    api.handle({ method: "DELETE", url: `/v1/rides/${rideOf(8).id}?base_version=900` });

    named("Opnieuw proberen", toast() ?? document).click();

    await vi.waitFor(() => expect(dialog()?.open).toBe(true));
    // The ride wiped last is back; the other still has no room.
    expect(api.state.rides.find((ride) => ride.id === rides[2]?.id)?.deleted).toBe(false);
    expect(api.state.rides.find((ride) => ride.id === rides[1]?.id)?.deleted).toBe(true);
  });

  // An answer of a newer build says the write went through; it takes no
  // other try from a ride that may still come back (Codex on #97).
  it("still offers a ride again when another ride of the undo was answered by a newer build", async () => {
    const api = playedApi({ today, ...network, rides: structuredClone(rides) });
    const { app } = appAround(api);
    await showRides({ ...app, client: createClient(playedFetch(api), () => true) }, still);
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 ritten gewist"));
    const [newer, late] = [rides[2]?.id ?? "", rides[1]?.id ?? ""];
    api.hooks.after = (request) => (request.method === "PUT" && request.url.endsWith(newer) ? { status: 200, body: { shape: "of a newer build" } } : undefined);
    api.hooks.before = (request) => (request.method === "PUT" && request.url.endsWith(late) ? "offline" : undefined);

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toContain(t("app.outdated")));
    expect(named("Opnieuw proberen", toast() ?? document)).toBeTruthy();
  });

  it("says so when none came back, and loads the list again when another device was first", async () => {
    const { api } = await open();
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit gewist"));
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(toast()?.querySelector(".toast__text")?.textContent).toBe("2 ritten gewist"));
    for (const ride of api.state.rides.filter((each) => each.deleted)) Object.assign(ride, { deleted: false, note: "Elders teruggezet", version: ride.version + 500 });

    named("Ongedaan maken", toast() ?? document).click();

    await vi.waitFor(() =>
      expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Niet teruggezet: 2 ritten op een ander toestel gewijzigd. Je ritten zijn opnieuw geladen."),
    );
    expect(toast()?.querySelectorAll("button")).toHaveLength(1);
    expect(rows()).toHaveLength(3);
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
    expect(document.querySelector(".card .empty-state h3")?.textContent).toBe("Geen ritten op deze dag");
    // The main action is there; the sentence offers another day or all rides.
    expect(document.querySelector(".empty-state a")).toBeNull();
  });

  // Found in a review of the whole code: a list left open past midnight kept
  // yesterday as today, and the new day could not be picked.
  it("follows the day past midnight while the list stays open", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let now = "2026-12-21";
      const api = playedApi({ today, ...network, rides: structuredClone(rides) });
      const { app } = appAround(api);
      await showRides({ ...app, today: () => now }, still);
      expect(day("dinsdag 22 december 2026")?.disabled).toBe(true);

      now = "2026-12-22";
      vi.advanceTimersByTime(60_000);

      expect(day("dinsdag 22 december 2026")?.disabled).toBe(false);
      expect(document.querySelector(".month-grid__day--today")?.getAttribute("data-day")).toBe("2026-12-22");
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts a day one less once a ride of it is wiped", async () => {
    await open();
    named("Wis", rows()[0]).click();

    await vi.waitFor(() => expect(day("maandag 21 december 2026, 1 rit")).not.toBeNull());
  });
});

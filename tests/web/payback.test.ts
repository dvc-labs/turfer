// @vitest-environment happy-dom
// The payback screen at /app/payback, on the made-up rides of the golden
// test: the stage of the pass, the line with the bus, and the tiles, with the
// figures the artefact showed. Without an age group or a tariff, no amount.
// The server is the played API; e2e/stats.spec.ts opens it in real browsers.
import { type Ride, rideWriteFields } from "@turfer/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showPayback } from "../../apps/web/src/payback.ts";
import { appAround, named, still, texts } from "./app-fixture.ts";
import { goldenAccount, goldenPass, goldenRides, goldenToday } from "./golden-account.ts";
import { type PlayedOptions, playedApi, playedId } from "./played-api.ts";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function open(options: Partial<PlayedOptions> = {}, { search = "", day = goldenToday } = {}) {
  const api = playedApi({ today: day, ...structuredClone(goldenAccount), ...options });
  const { app, went } = appAround(api, { day, search });
  await showPayback(app, still);
  return { api, app, went };
}

const tiles = () =>
  [...document.querySelectorAll(".tile")].map((tile) => [tile.querySelector("dt")?.textContent, tile.querySelector(".tile__value")?.textContent, tile.querySelector(".tile__detail")?.textContent]);
const stops = () => [...document.querySelectorAll<HTMLElement>(".route-line__stop")];

// The fields a write of a ride sends, from a ride of the account.
const writeOf = (ride: Ride) => Object.fromEntries(rideWriteFields.map((field) => [field, ride[field]])) as Omit<Ride, "id" | "version" | "deleted">;

describe("the payback of a pass", () => {
  // A write of another screen may end while this one is on show: a ride kept
  // in a form that was left before its answer came (api/client.md, part 5).
  // Found in a review of the whole code: the payback missed that ride until
  // the screen was opened again.
  it("counts a ride that is kept while it is on show", async () => {
    const { app } = await open();
    const count = () => document.querySelector(".card .section-header__count")?.textContent;
    const before = count();
    const first = goldenRides.find((ride) => ride.wallet_item_id === goldenPass.id)!;
    await app.client.putRide(playedId(990), { ...writeOf(first), planned_departure: "05:01", planned_arrival: "05:31", base_version: 0 });

    expect(before).toMatch(/^\d+ ritten$/);
    expect(count()).toBe(`${String(Number.parseInt(before ?? "0", 10) + 1)} ritten`);
  });

  // The first twelve rides: the pass of € 27,50 is paid back exactly.
  it("shows the stage, the line with the bus at the last ride, and the tiles, as the artefact", async () => {
    await open({ rides: structuredClone(goldenRides.slice(0, 12)) });

    expect(document.title).toBe("Turfer · terugverdienen");
    expect(document.querySelector("h1")?.textContent).toBe("Terugverdienen");
    expect(document.body.textContent).toContain("Winterpas · 5 december 2026 tot 3 januari 2027 · €\u00a027,50");
    expect(texts(".card .section-header h2")).toEqual(["Terugverdiend"]);
    // The count beside the stage says what it counts (Beslissingen 2026-12-30).
    expect(document.querySelector(".section-header__count")?.textContent).toBe("12 ritten");
    expect(stops()).toHaveLength(15);
    expect(stops().filter((stop) => stop.classList.contains("route-line__stop--done"))).toHaveLength(12);
    expect(document.querySelector(".route-line__bus")?.closest(".route-line__stop")).toBe(stops()[11]);
    expect(texts(".route-line__mark")).toEqual(["Minimum", "Terugverdiend"]);
    expect(document.querySelector(".route-line .visually-hidden")?.textContent).toBe("De bus staat bij halte 12 van 15.");
    expect(tiles()).toEqual([
      ["Ritten", "12 / 12", "minimum 8 · break-even 12"],
      ["Terugverdiend", "€\u00a028,50", "van €\u00a027,50 · los: €\u00a034,80"],
      ["Prijs per rit", "€\u00a02,29", "rittenkaart €\u00a02,38 · los €\u00a02,90"],
      ["Dagen te gaan", "1", "break-even gehaald"],
    ]);
  });

  it("counts every ride logged with the pass, a bonus past break-even", async () => {
    await open();

    expect(texts(".card .section-header h2")).toEqual(["Terugverdiend, met bonus"]);
    expect(document.body.textContent).toContain("17 bonusritten: je zit €\u00a041,38 boven break-even.");
    // The line ends at the last stop it has; the bus stays there.
    expect(document.querySelector(".route-line__bus")?.closest(".route-line__stop")).toBe(stops().at(-1));
  });

  it("leaves out a ride on a single ticket or on another pass", async () => {
    const rides = structuredClone(goldenRides.slice(0, 3));
    rides[1]!.wallet_item_id = null;
    rides[2]!.wallet_item_id = playedId(501);
    await open({ rides });

    expect(document.querySelector(".section-header__count")?.textContent).toBe("1 rit");
    expect(texts(".card .section-header h2")).toEqual(["1 van de 8 ritten"]);
  });
});

// The bus drives on from where it stood at the last visit (wish (e) of the
// UI review of 3.9a, Beslissingen 2026-12-31): this browser remembers, per
// pass, the rides of the last time the payback was on show.
describe("the bus between two visits", () => {
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const popped = () => [...document.querySelectorAll(".route-line__stop--pop .route-line__dot")].map((dot) => dot.textContent);
  const driving = () => document.querySelector(".route-line__bus--driving") !== null;
  beforeEach(() => vi.stubGlobal("matchMedia", (query: string) => ({ matches: !query.includes("reduce"), media: query })));
  afterEach(() => vi.unstubAllGlobals());

  it("stands where it is at the first visit, and drives on from there once rides came in", async () => {
    await open({ rides: structuredClone(goldenRides.slice(0, 6)) });
    await frame();
    expect(driving()).toBe(false);
    expect(popped()).toEqual([]);

    await open({ rides: structuredClone(goldenRides.slice(0, 9)) });
    await frame();
    expect(driving()).toBe(true);
    // Stop by stop, as the browser ends each stretch.
    for (let n = 0; n < 3; n++) document.querySelector(".route-line__bus")?.dispatchEvent(new Event("animationend"));
    expect(popped()).toEqual(["7", "8", "9"]);

    // Nothing came in since: it stands still.
    await open({ rides: structuredClone(goldenRides.slice(0, 9)) });
    await frame();
    expect(driving()).toBe(false);
  });

  it("remembers each pass on its own, as a count and nothing else", async () => {
    const later = { ...goldenPass, id: playedId(501), name: "Lentepas", first_day: "2027-03-01", last_day: "2027-03-31", version: 501 };
    await open({ rides: structuredClone(goldenRides.slice(0, 6)), wallet: [goldenPass, later] });
    await open({ rides: structuredClone(goldenRides.slice(0, 6)), wallet: [goldenPass, later] }, { search: `?id=${later.id}` });

    expect(JSON.parse(localStorage.getItem("turfer.bus") ?? "null")).toEqual({ [goldenPass.id]: 6, [later.id]: 0 });
  });

  it("keeps the rides of at most twenty passes, the latest", async () => {
    localStorage.setItem("turfer.bus", JSON.stringify(Object.fromEntries(Array.from({ length: 20 }, (_, n) => [playedId(600 + n), n]))));
    await open({ rides: structuredClone(goldenRides.slice(0, 6)) });

    const kept = JSON.parse(localStorage.getItem("turfer.bus") ?? "null") as Record<string, number>;
    expect(Object.keys(kept)).toHaveLength(20);
    expect(kept[playedId(600)]).toBeUndefined();
    expect(kept[goldenPass.id]).toBe(6);
  });

  it("drives nothing, and breaks nothing, when the browser keeps nothing or kept something else", async () => {
    localStorage.setItem("turfer.bus", "not a list");
    await open({ rides: structuredClone(goldenRides.slice(0, 9)) });
    await frame();
    expect(driving()).toBe(false);

    // Something under the name that is no whole number of rides counts as
    // nothing kept, and is not kept again.
    for (const kept of [{ [goldenPass.id]: "6" }, { [goldenPass.id]: -3 }, { [goldenPass.id]: 2.5 }, [6], null, 6]) {
      localStorage.setItem("turfer.bus", JSON.stringify(kept));
      await open({ rides: structuredClone(goldenRides.slice(0, 9)) });
      await frame();
      expect(driving(), JSON.stringify(kept)).toBe(false);
      expect(JSON.parse(localStorage.getItem("turfer.bus") ?? "null"), JSON.stringify(kept)).toEqual({ [goldenPass.id]: 9 });
    }

    // A browser that refuses its storage, as some do with strict settings:
    // even asking for it throws.
    const own = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get: () => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
    try {
      await open({ rides: structuredClone(goldenRides.slice(0, 12)) });
      await frame();
      expect(driving()).toBe(false);
      expect(document.querySelector(".route-line__bus")?.closest(".route-line__stop")).toBe(stops()[11]);
    } finally {
      if (own) Object.defineProperty(window, "localStorage", own);
      else Reflect.deleteProperty(window, "localStorage");
    }
  });
});

describe("a pass without an amount", () => {
  it("says that the age group is unknown, and shows no amount", async () => {
    await open({ ageGroups: [] });

    expect(texts(".card .section-header h2")).toEqual(["Nog geen bedrag"]);
    expect(document.body.textContent).toContain("Turfer kent je leeftijdsgroep nog niet");
    expect(document.body.textContent).not.toContain("€\u00a028");
    expect(tiles()).toEqual([
      ["Ritten", "29", "minimum 8"],
      ["Dagen te gaan", "1", undefined],
    ]);
    expect(document.querySelector(".route-line")).toBeNull();
  });

  it("says that a tariff is missing", async () => {
    await open({ tariffs: { ...goldenAccount.tariffs, tariffs: [] } });

    expect(document.body.textContent).toContain("Turfer kent nog geen tarief voor elke dag van deze pas.");
  });
});

describe("the choice of a pass", () => {
  const later = { ...goldenPass, id: playedId(501), name: "Lentepas", first_day: "2027-03-01", last_day: "2027-03-31", version: 501 };

  it("takes the pass that runs today, and offers the others", async () => {
    const { went } = await open({ wallet: [later, goldenPass] });

    expect(document.body.textContent).toContain("Winterpas · ");
    expect(document.querySelector<HTMLButtonElement>(".select__button")?.textContent).toContain("Winterpas");
    document.querySelector<HTMLButtonElement>(".select__button")?.click();
    // A tap: a pointer counts its clicks.
    [...document.querySelectorAll<HTMLElement>(".select__option label")]
      .find((option) => option.textContent === "Lentepas")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    await new Promise((resolve) => setTimeout(resolve));

    expect(went).toEqual([`/app/payback?id=${later.id}`]);
  });

  // Found by Codex on the repair: the list, left open after an arrow key
  // when the visitor went Back, closed once the next screen took the focus,
  // and Terugbetaald went to the pass picked, over the step Back.
  it("goes nowhere for a pick once the visitor went elsewhere", async () => {
    let shown = true;
    const api = playedApi({ today: goldenToday, ...structuredClone(goldenAccount), wallet: [later, goldenPass] });
    const { app, went } = appAround(api, { day: goldenToday });
    await showPayback(app, () => shown);
    document.querySelector<HTMLButtonElement>(".select__button")?.click();
    [...document.querySelectorAll<HTMLInputElement>(".select__options input[type=radio]")].find((radio) => radio.labels?.[0]?.textContent === "Lentepas")?.click();

    // Back: another screen is on show, and its content takes the focus.
    shown = false;
    const elsewhere = document.createElement("main");
    elsewhere.tabIndex = -1;
    document.body.append(elsewhere);
    elsewhere.focus();

    expect(document.querySelector<HTMLElement>(".select__options")?.hidden).toBe(true);
    expect(went).toEqual([]);
  });

  // Found by CodeRabbit: after an arrow key, a press on Back closed the list,
  // its pick drew the page anew under the press, and Back went nowhere.
  it("lets a press on Back through after an arrow key, and keeps the pass on show", async () => {
    const { went } = await open({ wallet: [later, goldenPass] });
    document.querySelector<HTMLButtonElement>(".select__button")?.click();
    [...document.querySelectorAll<HTMLInputElement>(".select__options input[type=radio]")].find((radio) => radio.labels?.[0]?.textContent === "Lentepas")?.click();
    const back = named("Terug");
    back.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));

    expect(went).toEqual([]);
    expect(back.isConnected).toBe(true);
    expect(document.querySelector<HTMLButtonElement>(".select__button")?.textContent).toContain("Winterpas");
  });

  // Found by CodeRabbit: a ride kept while the list of passes was open drew
  // the list anew, closed.
  it("keeps the list of passes open when a ride is kept meanwhile", async () => {
    const { app } = await open({ wallet: [later, goldenPass] });
    document.querySelector<HTMLButtonElement>(".select__button")?.click();
    const focused = document.activeElement;
    const first = goldenRides.find((ride) => ride.wallet_item_id === goldenPass.id)!;
    await app.client.putRide(playedId(991), { ...writeOf(first), planned_departure: "05:02", planned_arrival: "05:32", base_version: 0 });

    expect(document.querySelector<HTMLElement>(".select__options")?.hidden).toBe(false);
    expect(document.activeElement).toBe(focused);
    expect(document.querySelector(".card .section-header__count")?.textContent).toMatch(/^\d+ ritten$/);
  });

  // The arrow keys walk the list of passes, and the screen goes to the pass
  // once the list closes. Found in a review of the whole code: each arrow
  // went to another pass at once, which drew the screen anew and closed the
  // list under the keyboard.
  it("goes to a pass picked with the keyboard once the list closes, not on each arrow", async () => {
    const { went } = await open({ wallet: [later, goldenPass] });
    document.querySelector<HTMLButtonElement>(".select__button")?.click();
    // An arrow key clicks a radio button, without a pointer.
    [...document.querySelectorAll<HTMLInputElement>(".select__options input[type=radio]")].find((radio) => radio.labels?.[0]?.textContent === "Lentepas")?.click();

    expect(went).toEqual([]);
    expect(document.querySelector<HTMLElement>(".select__options")?.hidden).toBe(false);
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

    expect(went).toEqual([`/app/payback?id=${later.id}`]);
  });

  it("shows the pass the address names", async () => {
    await open({ wallet: [goldenPass, later] }, { search: `?id=${later.id}` });

    expect(document.body.textContent).toContain("Lentepas · ");
    expect(tiles().at(-1)).toEqual(["Dagen te gaan", "Start", "over 57 dagen"]);
  });

  it("says that there is no pass yet", async () => {
    await open({ wallet: [] });

    expect(texts(".empty-state h2")).toEqual(["Nog geen pas"]);
    expect(document.querySelector(".tile")).toBeNull();
  });
});

describe("the payback, when something is in the way", () => {
  it("asks to sign in, and shows no amount", async () => {
    await open({ signedIn: false });

    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(document.querySelector(".tile")).toBeNull();
  });

  it("shows sign-in when the session is gone during the load", async () => {
    const played = playedApi({ today: goldenToday, ...structuredClone(goldenAccount) });
    played.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? { status: 401, body: { code: "unauthenticated" } } : undefined);
    await showPayback(appAround(played, { day: goldenToday }).app, still);

    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(document.body.textContent).not.toContain("kon niet geladen worden");
  });

  // The rewards and tariffs need a session too: when they are the first to
  // find it gone, that is sign-in as well.
  it("shows sign-in when the tariffs find the session gone", async () => {
    const played = playedApi({ today: goldenToday, ...structuredClone(goldenAccount) });
    played.hooks.before = (request) => (request.url === "/v1/tariffs" ? { status: 401, body: { code: "unauthenticated" } } : undefined);
    await showPayback(appAround(played, { day: goldenToday }).app, still);

    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(document.body.textContent).not.toContain("kon niet geladen worden");
    expect(document.querySelector(".tile")).toBeNull();
  });

  // The account and the shared data are read at once. When one read fails
  // first for another reason and the other then finds the session gone,
  // sign-in wins: "cannot load" would leave the Turfer on a screen that never
  // loads, without a way to sign in (step 3.9b).
  it("shows sign-in when the session is gone, also when the other read failed first", async () => {
    const played = playedApi({ today: goldenToday, ...structuredClone(goldenAccount) });
    let release: (() => void) | undefined;
    played.hooks.wait = (request) => (request.url.startsWith("/v1/changes") ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    played.hooks.before = (request) =>
      request.url.startsWith("/v1/changes") ? { status: 401, body: { code: "unauthenticated" } } : request.url === "/v1/tariffs" ? "offline" : undefined;
    const shown = showPayback(appAround(played, { day: goldenToday }).app, still);
    await vi.waitFor(() => expect(release).toBeDefined());
    // The tariffs failed by now; the account answers after them.
    await new Promise((resolve) => setTimeout(resolve, 10));
    release?.();
    await shown;

    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(document.body.textContent).not.toContain("kon niet geladen worden");
  });

  it("says that it cannot load when the rewards and tariffs do not come", async () => {
    const played = playedApi({ today: goldenToday, ...structuredClone(goldenAccount) });
    played.hooks.before = (request) => (request.url === "/v1/tariffs" ? { status: 500, body: { code: "internal_error" } } : undefined);
    await showPayback(appAround(played, { day: goldenToday }).app, still);

    expect(document.body.textContent).toContain("Je pas kon niet geladen worden.");
  });

  it("draws nothing for someone who went elsewhere while it loaded", async () => {
    const played = playedApi({ today: goldenToday, ...structuredClone(goldenAccount) });
    let release: (() => void) | undefined;
    played.hooks.wait = (request) => (request.url.startsWith("/v1/changes") ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    let onShow = true;
    const shown = showPayback(appAround(played, { day: goldenToday }).app, () => onShow);
    await vi.waitFor(() => expect(release).toBeDefined());
    onShow = false;
    document.body.replaceChildren();
    release?.();
    await shown;

    expect(document.body.textContent).toBe("");
  });
});

// @vitest-environment happy-dom
// The screens of the app behind the real router, as main.ts starts them,
// around the played API. What a screen fetched may come after the visitor
// went on: it then draws nothing, says nothing and goes nowhere. And once a
// screen it went to has loaded, the keyboard starts at its content.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Router, createRouter } from "../../apps/web/src/components/router.ts";
import { appScreens } from "../../apps/web/src/screens.ts";
import { appAround, fieldOf, lines, named, network, rideOf, routeOf, stops, submit, toast, today, type } from "./app-fixture.ts";
import { type PlayedAnswer, type PlayedApi, type PlayedOptions, type PlayedRequest, playedApi } from "./played-api.ts";

let router: Router | undefined;
let hearing = 0;

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  hearing = 0;
});

afterEach(() => {
  router?.stop();
  router = undefined;
});

// The app at an address, as main.ts starts it, with the played API. What a
// test does with the API before the first screen asks anything comes first.
function start(address: string, options: Partial<PlayedOptions> = {}, first: (api: PlayedApi) => void = () => undefined) {
  history.replaceState(null, "", address);
  const api = playedApi({ today, ...network, ...options });
  first(api);
  // As main.ts does: sign-in that takes the place of a screen leaves it.
  const { app } = appAround(api, { leave: () => router?.leave() });
  // How many screens hear the client now.
  const hear = app.client.onChange;
  app.client.onChange = (listener) => {
    hearing++;
    const stop = hear(listener);
    return () => {
      hearing--;
      stop();
    };
  };
  app.go = (to, how) => router?.go(to, how);
  app.search = () => window.location.search;
  router = createRouter(appScreens(app));
  router.start();
  return api;
}

// Requests that wait until the test lets them through.
function hold(api: PlayedApi, which: (request: PlayedRequest) => boolean) {
  const held: (() => void)[] = [];
  api.hooks.wait = (request) => {
    if (!which(request)) return undefined;
    const { promise, resolve } = Promise.withResolvers<void>();
    held.push(resolve);
    return promise;
  };
  return {
    held,
    release: () => {
      delete api.hooks.wait;
      for (const go of held.splice(0)) go();
    },
  };
}

const heading = () => document.querySelector("h1")?.textContent;
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const loaded = (title: string) => vi.waitFor(() => expect(heading() === title && document.querySelector(".loading-state") === null).toBe(true));

// The rows of the routes on the list of routes, not those of the lines and
// stops under it that no route uses.
const routeRows = () => document.querySelectorAll('[aria-label="Routes"] .list-row');

describe("an answer that comes after the visitor went on", () => {
  it("leaves someone who left the form where they are when the ride is kept after", async () => {
    const api = start("/app/rides/new");
    await loaded("Nieuwe rit");
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Teststad Station");
    type(fieldOf("Naar (halte)"), "Teststad Markt");
    type(fieldOf("Gepland vertrek"), "742");
    const rides = hold(api, (request) => request.method === "PUT");
    submit();
    await vi.waitFor(() => expect(rides.held).toHaveLength(1));

    named("Annuleren").click();
    await loaded("Ritten");
    rides.release();
    await settle();

    expect(api.state.rides).toHaveLength(1);
    expect(window.location.pathname).toBe("/app/rides");
    expect(toast()).toBeNull();
  });

  // The question who is signed in, slow and then failing, belongs to the
  // screen that asked it.
  it("draws nothing of a session question that fails after another screen came", async () => {
    let session: ReturnType<typeof hold> | undefined;
    const api = start("/app/rides", {}, (played) => {
      session = hold(played, (request) => request.url === "/v1/session");
    });
    await vi.waitFor(() => expect(session?.held).toHaveLength(1));
    api.hooks.before = (request) => (request.url === "/v1/session" ? { status: 503, body: { code: "internal_error" } } : undefined);

    router?.go("/app/nothing");
    expect(heading()).toBe("Niet gevonden");
    session?.release();
    await settle();

    expect(heading()).toBe("Niet gevonden");
    expect(document.querySelector("main")?.textContent).not.toContain("niet bereikbaar");
  });

  // The screen to register, for a visitor: its question who is there belongs
  // to it, and a signed-in Turfer goes on to the rides in its place.
  it("draws no form to register over another screen when the session question answers late", async () => {
    let session: ReturnType<typeof hold> | undefined;
    start("/app/register", { signedIn: false }, (played) => {
      session = hold(played, (request) => request.url === "/v1/session");
    });
    await vi.waitFor(() => expect(session?.held).toHaveLength(1));
    router?.go("/app/nothing");
    session?.release();
    await settle();
    expect(heading()).toBe("Niet gevonden");
    expect(document.querySelector('input[name="password"]')).toBeNull();
  });

  it("shows a visitor the form to register, and sends a signed-in Turfer on to the rides in its place", async () => {
    start("/app/register", { signedIn: false });
    await vi.waitFor(() => expect(heading()).toBe("Registreren"));
    expect(document.querySelector('input[name="password"]')).not.toBeNull();

    router?.stop();
    document.body.replaceChildren();
    start("/app/register", { rides: [rideOf(1)] });
    await loaded("Ritten");
    expect(window.location.pathname).toBe("/app/rides");
  });

  const answers: [string, PlayedAnswer | undefined][] = [
    ["the rides", undefined],
    ["a refusal for a session that is gone", { status: 401, body: { code: "unauthenticated" } }],
    ["a fault", { status: 500, body: { code: "internal_error" } }],
  ];

  describe.each([
    ["the list", "/app/rides"],
    ["the form", "/app/rides/new"],
  ])("of %s that was loading", (_name, address) => {
    it.each(answers)("draws nothing over another screen when %s comes", async (_answer, instead) => {
      const api = start("/app", { rides: [rideOf(1)] });
      await loaded("Ritten");
      const changes = hold(api, (request) => request.url.startsWith("/v1/changes"));
      router?.go(address);
      await vi.waitFor(() => expect(changes.held).toHaveLength(1));
      if (instead) api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? instead : undefined);

      router?.go("/app/nothing");
      changes.release();
      await settle();

      expect(heading()).toBe("Niet gevonden");
      expect(document.querySelector("form, .list-row")).toBeNull();
      expect(document.querySelector("main button")).toBeNull();
    });
  });
});

// A write that ends after its form was left changes nothing on the screen
// that is on show: the form is gone. But the list that is on show by then
// read the account before that write came through, and stayed without the
// ride until it was opened again (review of phase 3). A list hears when the
// book of the client changes, and draws what it has now.
describe("a write that ends once its form was left", () => {
  it("shows in the list of rides that is on show by then", async () => {
    const api = start("/app/rides/new");
    await loaded("Nieuwe rit");
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Teststad Station");
    type(fieldOf("Naar (halte)"), "Teststad Markt");
    type(fieldOf("Gepland vertrek"), "742");
    const writes = hold(api, (request) => request.method === "PUT");
    submit();
    await vi.waitFor(() => expect(writes.held).toHaveLength(1));

    router?.go("/app/rides");
    await loaded("Ritten");
    expect(document.querySelectorAll(".list-row")).toHaveLength(0);
    writes.release();

    await vi.waitFor(() => expect(document.querySelectorAll(".list-row")).toHaveLength(1));
    expect(api.state.rides).toHaveLength(1);
    // Nothing of the form shows on the list: no message, and no way back.
    expect(toast()).toBeNull();
    expect(heading()).toBe("Ritten");
  });

  it("shows in the list of routes that is on show by then", async () => {
    const api = start("/app/routes/new");
    await loaded("Nieuwe route");
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Halte toevoegen"), "Teststad Station");
    named("Halte toevoegen").closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const writes = hold(api, (request) => request.method === "PUT");
    named("Route bewaren").click();
    await vi.waitFor(() => expect(writes.held).toHaveLength(1));

    router?.go("/app/routes");
    await loaded("Routes");
    expect(routeRows()).toHaveLength(0);
    writes.release();

    await vi.waitFor(() => expect(routeRows()).toHaveLength(1));
    expect(toast()).toBeNull();
  });

  it("shows in the stops on show by then, for what is typed in their search", async () => {
    const api = start("/app/rides/new");
    await loaded("Nieuwe rit");
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Teststad Station");
    type(fieldOf("Naar (halte)"), "Teststad Nieuw");
    const writes = hold(api, (request) => request.method === "PUT");
    named("Rit bewaren").click();
    await vi.waitFor(() => expect(writes.held).toHaveLength(1));

    router?.go("/app/stops");
    await loaded("Haltes");
    const search = fieldOf("Halte zoeken");
    search.focus();
    type(search, "nieuw");
    expect(document.querySelectorAll("main .list-row")).toHaveLength(0);
    writes.release();

    await vi.waitFor(() => expect([...document.querySelectorAll("main .list-row__title")].map((title) => title.textContent)).toEqual(["Teststad Nieuw"]));
    // The search field is not drawn anew: the keyboard stays in it, with
    // what was typed.
    expect(document.activeElement).toBe(search);
    expect(search.value).toBe("nieuw");
  });

  // The list is drawn anew for a change the visitor did not make. Every
  // control of it is a new element then: the keyboard must stay where it
  // was, on the same control of the same ride, or a late answer takes the
  // focus to the page and the arrow keys of the calendar do nothing more
  // (review of the pull request).
  describe("and the keyboard", () => {
    // A ride on its way from the form, and the list on show before it ends.
    async function listWhileWriting(rides: ReturnType<typeof rideOf>[]) {
      const api = start("/app/rides/new", { rides });
      await loaded("Nieuwe rit");
      type(fieldOf("Lijn"), "3");
      type(fieldOf("Van (halte)"), "Teststad Station");
      type(fieldOf("Naar (halte)"), "Teststad Markt");
      type(fieldOf("Gepland vertrek"), "815");
      const writes = hold(api, (request) => request.method === "PUT");
      submit();
      await vi.waitFor(() => expect(writes.held).toHaveLength(1));
      router?.go("/app/rides");
      await loaded("Ritten");
      return { api, writes };
    }
    const rows = () => [...document.querySelectorAll<HTMLElement>(".list-row")].filter((row) => !row.closest('[aria-label$="zonder route"]'));
    const active = () => document.activeElement as HTMLElement | null;

    it.each(["Terugrit", "Bewerk", "Wis"])("stays on %s of the same ride, also when that ride moves a row down", async (control) => {
      const ride = rideOf(1, { planned_departure: "07:42" });
      const { writes } = await listWhileWriting([ride]);
      named(control, rows()[0]).focus();
      writes.release();
      await vi.waitFor(() => expect(rows()).toHaveLength(2));
      await settle();

      // The new ride leaves later, so it stands first; the keyboard is on
      // the ride it was on.
      expect(active()?.isConnected).toBe(true);
      expect(active()).toBe(named(control, rows()[1]));
      expect(rows()[1]?.textContent).toContain("07:42");
    });

    it("stays on the day of the calendar that had it, and the arrow keys go on", async () => {
      const { writes } = await listWhileWriting([rideOf(1, { planned_departure: "07:42" })]);
      const day = () => document.querySelector<HTMLButtonElement>('.month-grid__day[tabindex="0"]');
      day()?.focus();
      expect(active()?.getAttribute("aria-label")).toBe("maandag 21 december 2026, 1 rit");
      writes.release();
      await vi.waitFor(() => expect(rows()).toHaveLength(2));
      await settle();

      expect(active()?.isConnected).toBe(true);
      // The same day, which now shows the ride that came in.
      expect(active()?.getAttribute("aria-label")).toBe("maandag 21 december 2026, 2 ritten");
      active()?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      expect(active()?.getAttribute("aria-label")).toContain("20 december 2026");
    });

    // Five rides on a phone fill the part on show. The ride that comes in
    // pushes the last one to the next part: the list follows the ride the
    // keyboard is on.
    it("follows the ride it is on to the next part of the list", async () => {
      const five = [1, 2, 3, 4, 5].map((n) => rideOf(n, { service_date: `2026-12-1${String(n)}`, planned_departure: "07:42" }));
      const { writes } = await listWhileWriting(five);
      expect(rows()).toHaveLength(5);
      named("Bewerk", rows()[4]).focus();
      const href = active()?.getAttribute("href");
      expect(href).toContain(rideOf(1).id);
      writes.release();
      await vi.waitFor(() => expect(document.querySelector(".section-header__count")?.textContent).toBe("6 ritten"));
      await settle();

      expect(active()?.isConnected).toBe(true);
      expect(active()?.getAttribute("href")).toBe(href);
      expect(rows()).toHaveLength(1);
    });

    it.each([
      { on: "Vorige", part: 1 },
      { on: "Volgende", part: 0 },
    ])("stays on $on of the pager, on the part that was on show", async ({ on, part }) => {
      const six = [1, 2, 3, 4, 5, 6].map((n) => rideOf(n, { service_date: `2026-12-1${String(n)}`, planned_departure: "07:42" }));
      const { writes } = await listWhileWriting(six);
      if (part === 1) named("Volgende").click();
      named(on).focus();
      writes.release();
      await vi.waitFor(() => expect(document.querySelector(".section-header__count")?.textContent).toBe("7 ritten"));
      await settle();

      expect(active()).toBe(named(on));
      expect(document.querySelector(".pager__position")?.textContent).toBe(part === 1 ? "6 tot 7 van 7" : "1 tot 5 van 7");
    });

    it("stays on the button that shows all rides again", async () => {
      const { writes } = await listWhileWriting([rideOf(1, { planned_departure: "07:42" })]);
      document.querySelector<HTMLButtonElement>('.month-grid__day[tabindex="0"]')?.click();
      named("Toon alle ritten").focus();
      writes.release();
      await vi.waitFor(() => expect(rows()).toHaveLength(2));
      await settle();

      expect(active()).toBe(named("Toon alle ritten"));
    });

    it("takes no focus that was elsewhere on the page", async () => {
      const { writes } = await listWhileWriting([rideOf(1, { planned_departure: "07:42" })]);
      const elsewhere = named("Statistieken");
      elsewhere.focus();
      writes.release();
      await vi.waitFor(() => expect(rows()).toHaveLength(2));
      await settle();

      expect(active()).toBe(elsewhere);
    });

    it.each(["Bewerk", "Wis"])("stays on %s of the same route in the list of routes", async (control) => {
      const route = routeOf(1, lines.seventy.id, [stops.church.id, stops.station.id]);
      const api = start("/app/routes/new", { routes: [route] });
      await loaded("Nieuwe route");
      type(fieldOf("Lijn"), "3");
      type(fieldOf("Halte toevoegen"), "Teststad Station");
      named("Halte toevoegen").closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      const writes = hold(api, (request) => request.method === "PUT");
      named("Route bewaren").click();
      await vi.waitFor(() => expect(writes.held).toHaveLength(1));
      router?.go("/app/routes");
      await loaded("Routes");
      named(control, rows()[0]).focus();
      writes.release();
      await vi.waitFor(() => expect(rows()).toHaveLength(2));
      await settle();

      // Line 3 comes before line 70a: the route it was on is the second now.
      expect(active()?.isConnected).toBe(true);
      expect(active()).toBe(named(control, rows()[1]));
      expect(rows()[1]?.textContent).toContain("70a");
    });
  });

  // A screen that was left hears nothing more: it draws nothing over the
  // screen that is on show.
  it("draws no list over another screen", async () => {
    const api = start("/app/rides", { rides: [rideOf(1)] });
    await loaded("Ritten");
    router?.go("/app/rides/new");
    await loaded("Nieuwe rit");
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Teststad Station");
    type(fieldOf("Naar (halte)"), "Teststad Markt");
    type(fieldOf("Gepland vertrek"), "815");
    const writes = hold(api, (request) => request.method === "PUT");
    submit();
    await vi.waitFor(() => expect(writes.held).toHaveLength(1));
    expect(hearing).toBe(1);
    router?.go("/app/nothing");
    writes.release();
    await settle();

    expect(heading()).toBe("Niet gevonden");
    expect(document.querySelector(".list-row")).toBeNull();
    // And it stopped listening: a list that was left holds on to nothing.
    expect(hearing).toBe(0);
  });
});

// Once a screen hears that nobody is signed in any more, sign-in takes its
// place at the same address (session.expired()). The screen is left: what it
// still awaited, such as a wipe that came through later, says and draws
// nothing over sign-in (api/client.md, part 6).
describe("a screen whose session is gone", () => {
  it("says and draws nothing over sign-in of what it still awaited", async () => {
    const api = start("/app/rides", { rides: [rideOf(1), rideOf(2)] });
    await loaded("Ritten");
    const rows = () => document.querySelectorAll<HTMLElement>(".list-row");
    // The first wipe comes through on the server, and its answer waits.
    const answered: (() => void)[] = [];
    api.hooks.answered = (request) => (request.method === "DELETE" ? new Promise<void>((resolve) => answered.push(resolve)) : undefined);
    named("Wis", rows()[0]).click();
    await vi.waitFor(() => expect(answered).toHaveLength(1));
    delete api.hooks.answered;
    // The session ends, and the second wipe hears so.
    api.state.signedIn = false;
    named("Wis", rows()[1]).click();
    await vi.waitFor(() => expect(named("Aanmelden met Google")).toBeTruthy());
    expect(hearing).toBe(1);

    answered[0]?.();
    await settle();

    expect(api.state.rides.filter((ride) => ride.deleted)).toHaveLength(1);
    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(document.querySelector(".list-row")).toBeNull();
    expect(toast()).toBeNull();
    // And the list stopped listening at the change the wipe brought.
    expect(hearing).toBe(0);
  });
});

// An address under /app that the app does not know (A3 of the menu review
// of 3.9a): not-found, with the frame of whoever is there, as on every
// screen. A signed-in Turfer could not sign out there, and a theme chosen
// there stayed out of the account.
describe("an address of the app that has nothing", () => {
  const wayIn = () => document.querySelector("header .account-link");
  const menuButtons = () => [...document.querySelectorAll("header .menu__panel button")].map((button) => button.textContent);

  it("offers a signed-in Turfer sign-out, the theme of the account and the way to the rides", async () => {
    const api = start("/app/does-not-exist", { me: { locale: "nl", theme: "dark", share_dashboard: false, version: 1 } });
    await vi.waitFor(() => expect(wayIn()?.textContent).toBe("Mijn ritten"));
    await settle();

    expect(document.querySelector("h1")?.textContent).toBe("Niet gevonden");
    expect(menuButtons()).toEqual(["Afmelden"]);
    expect(document.documentElement.dataset["theme"]).toBe("dark");

    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();
    await vi.waitFor(() => expect(api.state.me.theme).toBe("light"));
  });

  it("offers a visitor not-found with the link to sign in, never sign-in itself", async () => {
    start("/app/does-not-exist", { signedIn: false });
    await vi.waitFor(() => expect(wayIn()?.textContent).toBe("Aanmelden"));

    expect(document.querySelector("h1")?.textContent).toBe("Niet gevonden");
    expect(menuButtons()).toEqual([]);
    expect(document.body.textContent).not.toContain("Aanmelden met Google");
  });
});

describe("the keyboard on another screen", () => {
  it("starts at the content once the screen has loaded", async () => {
    const api = start("/app/rides");
    await loaded("Ritten");
    const changes = hold(api, (request) => request.url.startsWith("/v1/changes"));

    named("Nieuwe rit").click();
    await vi.waitFor(() => expect(changes.held).toHaveLength(1));
    expect(document.activeElement?.id).toBe("main");
    changes.release();
    await loaded("Nieuwe rit");

    expect(document.activeElement?.id).toBe("main");
    expect(document.activeElement?.querySelector("form")).not.toBeNull();
  });
});

// Back goes to the screen the visitor came from by a link: a stop opened in
// the statistics goes back to them, and a ride started at a stop back to
// that stop. A screen opened otherwise goes back to its own place.
describe("the way back", () => {
  const ride = rideOf(1, { from_stop_id: stops.station.id, to_stop_id: stops.market.id });
  const stopPage = `/app/stops/stop?id=${stops.market.id}`;
  const backLink = () => document.querySelector<HTMLAnchorElement>(".page-back a");
  const linkNamed = (name: string) => [...document.querySelectorAll<HTMLAnchorElement>("main a")].find((link) => link.textContent === name);
  // Steps back in the history, as the test browser takes none: the address
  // of the step it lands on, with what the tab kept for it.
  const backTo = (address: string, state: unknown = null) =>
    vi.spyOn(history, "go").mockImplementation(() => {
      history.replaceState(state, "", address);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

  afterEach(() => vi.restoreAllMocks());

  it("leads from a stop opened in the statistics back to them, as a step back in the history", async () => {
    start("/app/stats", { rides: [ride] });
    await loaded("Statistieken");
    linkNamed("Teststad Markt")?.click();
    await loaded("Teststad Markt");
    expect(`${location.pathname}${location.search}`).toBe(stopPage);
    expect(backLink()?.getAttribute("href")).toBe("/app/stats");

    const back = backTo("/app/stats");
    backLink()?.click();
    expect(back).toHaveBeenCalledExactlyOnceWith(-1);
    await loaded("Statistieken");
    expect(backLink()?.getAttribute("href")).toBe("/app/rides");
  });

  // The same stop opened from the stops and later from the statistics, and
  // the first visit again from the history menu of the browser: its Back
  // leads to the stops again, as a step back in the history.
  it("leads Back of another visit of the same stop back to where that visit came from", async () => {
    start("/app/stops", { rides: [ride] });
    await loaded("Haltes");
    history.replaceState(null, "", "/app/stats");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await loaded("Statistieken");
    linkNamed("Teststad Markt")?.click();
    await loaded("Teststad Markt");
    expect(backLink()?.getAttribute("href")).toBe("/app/stats");

    history.replaceState({ from: "/app/stops", steps: 1 }, "", stopPage);
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(backLink()?.getAttribute("href")).toBe("/app/stops");
    const back = backTo("/app/stops");
    backLink()?.click();
    expect(back).toHaveBeenCalledExactlyOnceWith(-1);
    await loaded("Haltes");
  });

  it("leads from a stop opened otherwise back to the stops, and from there to the rides", async () => {
    start(stopPage, { rides: [ride] });
    await loaded("Teststad Markt");
    expect(backLink()?.getAttribute("href")).toBe("/app/stops");

    backLink()?.click();
    await loaded("Haltes");
    expect(backLink()?.getAttribute("href")).toBe("/app/rides");
  });

  it("leads Back and Annuleren of a ride started at a stop back to that stop, and a kept ride to the rides", async () => {
    const api = start(stopPage, { rides: [ride] });
    await loaded("Teststad Markt");
    linkNamed("Nieuwe rit vanaf hier")?.click();
    await loaded("Nieuwe rit");
    expect(backLink()?.getAttribute("href")).toBe(stopPage);
    expect(linkNamed("Annuleren")?.getAttribute("href")).toBe(stopPage);

    type(fieldOf("Lijn"), "3");
    type(fieldOf("Naar (halte)"), "Voorbeeldgem Kerk");
    type(fieldOf("Gepland vertrek"), "1715");
    submit();
    await vi.waitFor(() => expect(location.pathname).toBe("/app/rides"));
    expect(api.state.rides).toHaveLength(2);
  });

  it("leads Annuleren of a ride started at a stop back to it as a step back in the history", async () => {
    start(stopPage, { rides: [ride] });
    await loaded("Teststad Markt");
    linkNamed("Nieuwe rit vanaf hier")?.click();
    await loaded("Nieuwe rit");

    const back = backTo(stopPage);
    linkNamed("Annuleren")?.click();
    expect(back).toHaveBeenCalledExactlyOnceWith(-1);
    await loaded("Teststad Markt");
  });

  it("leads Annuleren of a ride form opened from the rides back to the rides", async () => {
    start("/app/rides");
    await loaded("Ritten");
    named("Nieuwe rit").click();
    await loaded("Nieuwe rit");

    expect(backLink()?.getAttribute("href")).toBe("/app/rides");
    expect(linkNamed("Annuleren")?.getAttribute("href")).toBe("/app/rides");
  });
});

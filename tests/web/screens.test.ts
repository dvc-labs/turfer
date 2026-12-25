// @vitest-environment happy-dom
// The screens of the app behind the real router, as main.ts starts them,
// around the played API. What a screen fetched may come after the visitor
// went on: it then draws nothing, says nothing and goes nowhere. And once a
// screen it went to has loaded, the keyboard starts at its content.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Router, createRouter } from "../../apps/web/src/components/router.ts";
import { appScreens } from "../../apps/web/src/screens.ts";
import { appAround, fieldOf, named, network, rideOf, submit, toast, today, type } from "./app-fixture.ts";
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
  const { app } = appAround(api);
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
    named("Route opslaan").click();
    await vi.waitFor(() => expect(writes.held).toHaveLength(1));

    router?.go("/app/routes");
    await loaded("Routes");
    expect(document.querySelectorAll(".list-row")).toHaveLength(0);
    writes.release();

    await vi.waitFor(() => expect(document.querySelectorAll(".list-row")).toHaveLength(1));
    expect(toast()).toBeNull();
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

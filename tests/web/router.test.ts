// @vitest-environment happy-dom
// Every screen of the app has its own address under /app, kept with the
// History API: a reload, a bookmark or a link shows the same screen, and the
// back and forward buttons of the browser work. The words are English, lower
// case, with hyphens, and the same for every language. An address the app
// does not know shows the not-found screen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Router, type Still, createRouter, isAppPath, wayBack } from "../../apps/web/src/components/router.ts";
import { buttonLink } from "../../apps/web/src/components/button.ts";
import { showToast } from "../../apps/web/src/components/toast.ts";
import { el } from "../../apps/web/src/dom.ts";

let router: Router | undefined;

beforeEach(() => {
  document.body.replaceChildren();
  history.replaceState(null, "", "/app");
});

afterEach(() => {
  router?.stop();
  router = undefined;
  vi.restoreAllMocks();
});

// Screens that only say which one was shown, as a screen fills the page.
// Each keeps what the router told it about being on show.
function screens() {
  const shown: string[] = [];
  const visits: { name: string; still: Still }[] = [];
  const screen = (name: string) => (still: Still) => {
    shown.push(name);
    visits.push({ name, still });
    document.body.replaceChildren(el("main", { attrs: { id: "main", tabindex: "-1" } }, name));
  };
  return {
    shown,
    visits,
    options: {
      screens: { "/app": screen("home"), "/app/rides": screen("rides"), "/app/rides/new": screen("new ride") },
      notFound: screen("not found"),
    },
  };
}

let visits: { name: string; still: Still }[] = [];

function start(address: string) {
  // One router at a time, as on a page.
  router?.stop();
  history.replaceState(null, "", address);
  const made = screens();
  visits = made.visits;
  router = createRouter(made.options);
  router.start();
  return made.shown;
}
const stillOn = () => visits.map((visit) => `${visit.name}: ${String(visit.still())}`);

// A link in the page, clicked as a visitor would. Returns whether the
// browser was left to follow it. The test browser would then really follow
// it, so the window stops it once the router has had its turn.
function click(href: string, init: MouseEventInit = {}, attrs: Record<string, string> = {}) {
  const anchor = el("a", { attrs: { href, ...attrs } }, "link");
  document.body.append(anchor);
  let left = false;
  const stop = (event: Event) => {
    left = !event.defaultPrevented;
    event.preventDefault();
  };
  window.addEventListener("click", stop);
  anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }));
  window.removeEventListener("click", stop);
  return left;
}

// What the browser does on its back or forward button: the address changes,
// then the page hears of it.
function historyStep(address: string) {
  history.replaceState(null, "", address);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

describe("the router of a page that runs an older build than the server", () => {
  // build.ts: once the server runs another build, the next screen loads the
  // page anew, with the new build. The screen that is left is left anyway.
  function startOutdated(address: string, state: { outdated: boolean; busy: boolean }) {
    router?.stop();
    history.replaceState(null, "", address);
    const made = screens();
    visits = made.visits;
    const loads: string[] = [];
    router = createRouter({
      ...made.options,
      outdated: () => state.outdated,
      busy: () => state.busy,
      load: (to, replace, kept) => void loads.push(`${replace ? "in place of this: " : ""}${to}${kept === null ? "" : ` back to ${kept.from} in ${String(kept.steps)}`}`),
      reload: () => void loads.push("this entry again"),
    });
    router.start();
    return { shown: made.shown, loads };
  }

  it("loads the page anew for the next screen, by a link, a step of a screen or Back", () => {
    const state = { outdated: false, busy: false };
    const { shown, loads } = startOutdated("/app/rides", state);
    router?.go("/app/rides/new");
    expect(shown).toEqual(["rides", "new ride"]);

    state.outdated = true;
    click("/app");
    // The screen that is left hears so before the page goes.
    expect(stillOn()).toEqual(["rides: false", "new ride: false"]);
    router?.go("/app/rides?id=1", { replace: true });
    historyStep("/app/rides#main");

    expect(loads).toEqual(["/app back to /app/rides/new in 1", "in place of this: /app/rides?id=1", "this entry again"]);
    expect(shown).toEqual(["rides", "new ride"]);
  });

  // The new load is the step the link takes: it keeps the way back, and so
  // does a load that takes the place of an address.
  it("keeps the way back over a new load", () => {
    const loads: [string, boolean, unknown][] = [];
    router?.stop();
    history.replaceState({ from: "/app", steps: 1 }, "", "/app/rides");
    router = createRouter({ ...screens().options, outdated: () => true, load: (to, replace, kept) => void loads.push([to, replace, kept]) });
    router.start();

    click("/app/rides/new");
    router.go("/app/rides/new", { replace: true });
    router.go("/app/rides/new");

    expect(loads).toEqual([
      ["/app/rides/new", false, { from: "/app/rides", steps: 1 }],
      ["/app/rides/new", true, { from: "/app", steps: 1 }],
      ["/app/rides/new", false, null],
    ]);
  });

  // Review of #77: a save of more than one write, still on its way on the
  // screen that is left, would be cut in half by a new load.
  // What a screen says on its way to the next one is kept in the tab before
  // the page goes, and said after the load (write-message.ts).
  it("says that the page is about to load anew before it does, and only then", () => {
    const steps: string[] = [];
    router?.stop();
    history.replaceState(null, "", "/app/rides");
    const state = { outdated: false };
    router = createRouter({
      ...screens().options,
      outdated: () => state.outdated,
      leaving: () => void steps.push("leaving"),
      load: (to) => void steps.push(`load ${to}`),
      reload: () => void steps.push("this entry again"),
    });
    router.start();
    router.go("/app/rides/new");
    expect(steps).toEqual([]);

    state.outdated = true;
    router.go("/app/rides");
    historyStep("/app");

    expect(steps).toEqual(["leaving", "load /app/rides", "leaving", "this entry again"]);
  });

  it("stays within the page while a write is on its way, and loads anew at the step after", () => {
    const state = { outdated: true, busy: true };
    const { shown, loads } = startOutdated("/app/rides/new", state);

    router?.go("/app/rides");
    state.busy = false;
    router?.go("/app/stats-are-not-here");

    expect(shown).toEqual(["new ride", "rides"]);
    expect(loads).toEqual(["/app/stats-are-not-here"]);
  });
});

describe("the router", () => {
  it("shows the screen of the address it starts at, so a reload gives the same screen", () => {
    expect(start("/app/rides")).toEqual(["rides"]);
    expect(start("/app/rides/new")).toEqual(["new ride"]);
    expect(start("/app")).toEqual(["home"]);
  });

  it("finds the screen by the path alone, and leaves the query to the screen", () => {
    expect(start("/app?error=account_not_allowed")).toEqual(["home"]);
    expect(location.search).toBe("?error=account_not_allowed");
  });

  it.each(["/app/ritten", "/app/Rides", "/app/rides/", "/app/rides/new/extra", "/app/rides%2fnew", "/app//rides"])(
    "shows the not-found screen at %s, an address it does not know",
    (address) => {
      expect(start(address)).toEqual(["not found"]);
    },
  );

  it("goes to the screen of a link under /app without loading the page again", () => {
    const shown = start("/app");
    const push = vi.spyOn(history, "pushState");

    expect(click("/app/rides")).toBe(false);
    expect(shown).toEqual(["home", "rides"]);
    expect(location.pathname).toBe("/app/rides");
    expect(push).toHaveBeenCalledOnce();
  });

  it("keeps the query and the fragment of the link in the address", () => {
    start("/app");
    click("/app/rides?month=2026-12#today");

    expect(`${location.pathname}${location.search}${location.hash}`).toBe("/app/rides?month=2026-12#today");
  });

  it("adds no step to the history for a link to the address it is at", () => {
    const shown = start("/app/rides");
    const push = vi.spyOn(history, "pushState");

    expect(click("/app/rides")).toBe(false);
    expect(push).not.toHaveBeenCalled();
    expect(shown).toEqual(["rides", "rides"]);
  });

  it("moves the focus to the content of the new screen, for the keyboard and a screen reader", () => {
    start("/app");
    click("/app/rides");

    expect(document.activeElement?.id).toBe("main");
  });

  it("leaves the focus where it is on the first screen", () => {
    start("/app/rides");

    expect(document.activeElement).toBe(document.body);
  });

  it.each([
    ["a new tab", { ctrlKey: true }, {}],
    ["a new tab on a Mac", { metaKey: true }, {}],
    ["a new window", { shiftKey: true }, {}],
    ["a download", { altKey: true }, {}],
    ["the middle button", { button: 1 }, {}],
    ["a link that opens elsewhere", {}, { target: "_blank" }],
    ["a link that downloads", {}, { download: "" }],
  ] as const)("leaves %s to the browser", (_name, init, attrs) => {
    const shown = start("/app");

    expect(click("/app/rides", init, attrs)).toBe(true);
    expect(shown).toEqual(["home"]);
    expect(location.pathname).toBe("/app");
  });

  it.each(["/", "/apple", "/v1/session", "https://example.com/app/rides", "//example.com/app/rides", "mailto:turfer@example.com"])(
    "leaves a link to %s, outside the app, to the browser",
    (href) => {
      const shown = start("/app");

      expect(click(href)).toBe(true);
      expect(shown).toEqual(["home"]);
    },
  );

  it("leaves a jump within the screen, such as the skip link, to the browser", () => {
    const shown = start("/app/rides");

    expect(click("#main")).toBe(true);
    expect(shown).toEqual(["rides"]);
  });

  it("leaves a click that a block already handled alone", () => {
    const shown = start("/app");
    const anchor = el("a", { attrs: { href: "/app/rides" }, on: { click: (event) => event.preventDefault() } }, "link");
    document.body.append(anchor);
    anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));

    expect(shown).toEqual(["home"]);
  });

  it("follows a click on something inside a link, such as its words in a span", () => {
    const shown = start("/app");
    const words = el("span", {}, "Ritten");
    document.body.append(el("a", { attrs: { href: "/app/rides" } }, words));
    words.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));

    expect(shown).toEqual(["home", "rides"]);
  });

  it("follows the back and forward buttons of the browser", () => {
    const shown = start("/app");
    click("/app/rides");
    historyStep("/app");
    historyStep("/app/rides");

    expect(shown).toEqual(["home", "rides", "home", "rides"]);
  });

  it("draws the screen once for a step back within it, as after the skip link", () => {
    const shown = start("/app/rides");
    historyStep("/app/rides#main");
    historyStep("/app/rides");

    expect(shown).toEqual(["rides"]);
  });

  // What a screen fetched may come after the visitor went on: the screen
  // asks the router whether it is still the one on show before it draws.
  it("tells each visit of a screen whether it is still the one on show", () => {
    start("/app/rides");
    expect(stillOn()).toEqual(["rides: true"]);

    click("/app/rides/new");
    expect(stillOn()).toEqual(["rides: false", "new ride: true"]);

    historyStep("/app/rides");
    expect(stillOn()).toEqual(["rides: false", "new ride: false", "rides: true"]);

    // The same address again is another visit: what the first one fetched
    // is not for the second.
    router?.go("/app/rides");
    expect(stillOn()).toEqual(["rides: false", "new ride: false", "rides: false", "rides: true"]);

    // A jump within the screen is the same visit.
    historyStep("/app/rides#main");
    expect(stillOn().at(-1)).toBe("rides: true");

    // An address the app does not know is a visit too.
    click("/app/nothing");
    expect(stillOn()).toEqual(["rides: false", "new ride: false", "rides: false", "rides: false", "not found: true"]);
  });

  // Sign-in can take the place of a screen at the same address, once the
  // session is gone (session.expired()). The screen is left all the same:
  // what it still awaits must say and draw nothing over sign-in.
  it("tells a visit that it is left once sign-in takes its place, without another screen", () => {
    start("/app/rides");
    expect(stillOn()).toEqual(["rides: true"]);

    router?.leave();
    expect(stillOn()).toEqual(["rides: false"]);
    expect(location.pathname).toBe("/app/rides");

    // The next screen is a visit of its own, on show as always.
    click("/app/rides/new");
    expect(stillOn()).toEqual(["rides: false", "new ride: true"]);
  });

  it("goes to a screen when a screen asks, as after saving a ride", () => {
    const shown = start("/app/rides/new");
    router?.go("/app/rides");

    expect(shown).toEqual(["new ride", "rides"]);
    expect(location.pathname).toBe("/app/rides");
  });

  // Sign-in comes back at /app, which has no screen of its own for someone
  // who is signed in: the rides take its place, so that back does not return
  // to an address that only sends on again.
  it("can take the place of the address it leaves", () => {
    const shown = start("/app");
    const before = history.length;

    router?.go("/app/rides", { replace: true });

    expect(window.location.pathname).toBe("/app/rides");
    expect(history.length).toBe(before);
    expect(shown).toEqual(["home", "rides"]);
  });

  // A message is about what just happened on a screen: it does not come
  // along to the next one. What a screen says after it sent the visitor on,
  // such as "Rit bewaard", is said on the new screen.
  it("leaves the message of a screen behind on the way to another", () => {
    // Screens that leave the page as it is, so that only the router can
    // have taken the message away.
    router?.stop();
    history.replaceState(null, "", "/app/rides");
    router = createRouter({ screens: { "/app/rides": () => undefined, "/app/rides/new": () => undefined }, notFound: () => undefined });
    router.start();
    const old = showToast({ kind: "error", text: "De rit is niet gewist.", close: "Sluiten" });

    router?.go("/app/rides/new");
    expect(old.isConnected).toBe(false);

    const kept = showToast({ kind: "success", text: "Rit bewaard", close: "Sluiten" });
    expect(kept.isConnected).toBe(true);
  });

  // A message of a screen that waits for its turn, such as one that came
  // late while an error was on show, belongs to that visit: once another
  // screen comes, the screen it was about is left, and it never shows
  // (review of Codex on #93). The router ends the visit before it takes the
  // messages away; the other way round, the message got its turn while the
  // old visit still said yes, and stayed on the new screen.
  it("drops a message that waited for its turn on the screen that is left", () => {
    router?.stop();
    history.replaceState(null, "", "/app/rides");
    const visits: Still[] = [];
    router = createRouter({ screens: { "/app/rides": (still) => void visits.push(still), "/app/rides/new": (still) => void visits.push(still) }, notFound: () => undefined });
    router.start();
    const onShow = visits[0];
    if (!onShow) throw new Error("No visit");
    showToast({ kind: "error", text: "De rit is niet teruggezet.", action: { label: "Opnieuw proberen", onClick: () => undefined }, close: "Sluiten" });
    const late = showToast({ kind: "warning", text: "Het is niet zeker of de rit gewist is.", close: "Sluiten", waits: { still: onShow } });

    router?.go("/app/rides/new");

    expect(late.isConnected).toBe(false);
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("goes nowhere outside the app when a screen asks", () => {
    start("/app");

    for (const address of ["/", "/v1/session", "https://example.com/app", "//example.com/app"]) {
      expect(() => router?.go(address), address).toThrow(/under \/app/);
    }
  });

  it("stops following links and the history once stopped", () => {
    const shown = start("/app");
    router?.stop();

    expect(click("/app/rides")).toBe(true);
    historyStep("/app/rides");
    expect(shown).toEqual(["home"]);
  });

  it.each(["/app/rides", "/app/rides/new", "/app/line-colours", "/app/stats-2026"])("takes %s as the address of a screen", (address) => {
    expect(() => createRouter({ screens: { [address]: () => undefined }, notFound: () => undefined })).not.toThrow();
  });

  // One address for every language, in the words of the API: never Dutch,
  // never a capital, never a trailing slash, never a file name or a query.
  it.each(["/rides", "/app/", "/app/Rides", "/app/rides/", "/app/new_ride", "/app/ritten.html", "/app/rides?new", "/app//rides", "/app/-rides", "/app/rides-", "/app/rides--new"])(
    "refuses %s as the address of a screen",
    (address) => {
      expect(() => createRouter({ screens: { [address]: () => undefined }, notFound: () => undefined })).toThrow(/address of a screen/);
    },
  );
});

// Back goes to the screen the visitor came from by a link, kept with that
// step in the history of the tab, so it holds over a reload as the back
// button of the browser does. A screen opened otherwise goes back to its
// own place. A step back, and a step a screen takes by itself, keep none.
describe("the way back", () => {
  // The app as a page that loads at an address with what the history of the
  // tab kept for it, as after a reload; and a back button the test sees.
  function reload(address: string, state: unknown) {
    router?.stop();
    history.replaceState(state, "", address);
    const made = screens();
    visits = made.visits;
    const back = vi.fn();
    router = createRouter({ ...made.options, back });
    router.start();
    return back;
  }
  const backLink = (href: string, ownPlace = href) => click(href, {}, { "data-back": ownPlace });

  it("is the screen a link was clicked on", () => {
    start("/app/rides");
    click("/app/rides/new?from=x");

    expect(wayBack("/app")).toBe("/app/rides");
    expect(history.state).toEqual({ from: "/app/rides", steps: 1 });
  });

  // A browser leaves a backslash in a query as it is.
  it("keeps no way back from a screen whose address a link could not take", () => {
    start("/app/rides?month=\\");
    expect(location.search).toBe("?month=\\");
    click("/app/rides/new");

    expect(history.state).toBeNull();
    expect(wayBack("/app")).toBe("/app");
  });

  it("keeps the query of the screen a link was clicked on", () => {
    start("/app/rides?month=2026-11");
    click("/app/rides/new");

    expect(wayBack("/app")).toBe("/app/rides?month=2026-11");
  });

  it("is the screen's own place for a screen opened otherwise, as from a bookmark or a new tab", () => {
    start("/app/rides/new");

    expect(wayBack("/app/rides")).toBe("/app/rides");
  });

  it("holds over a reload, as the tab keeps its history", () => {
    reload("/app/rides/new", { from: "/app", steps: 1 });

    expect(wayBack("/app/rides")).toBe("/app");
  });

  // Only a screen of Turfer at this site can be a way back: never another
  // site, an address the app does not know, or the screen itself.
  it.each([
    ["another site", "https://example.com/app"],
    ["another site without its scheme", "//example.com/app"],
    ["a path with a backslash", "/\\example.com/app"],
    ["a page outside the app", "/v1/session"],
    ["an address the app does not know", "/app/nothing"],
    ["a script", "javascript:alert(1)"],
    ["the screen itself", "/app/rides/new"],
    ["a path with a fragment", "/app/rides#main"],
    // A link of the page takes no backslash or space either (buttonLink),
    // and a screen whose Back it could not draw would not draw at all.
    ["a backslash in its query", "/app/rides?month=\\"],
    ["a space in its query", "/app/rides?month= 1"],
    ["an address a browser cannot read", "/\\["],
    ["no text", 42],
  ])("is never %s", (_, from) => {
    reload("/app/rides/new", { from, steps: 1 });

    expect(wayBack("/app/rides")).toBe("/app/rides");
  });

  it("goes back in the history to the screen the visitor came from", () => {
    const back = reload("/app/rides/new", { from: "/app", steps: 1 });
    const push = vi.spyOn(history, "pushState");

    expect(backLink("/app")).toBe(false);
    expect(back).toHaveBeenCalledExactlyOnceWith(1);
    expect(push).not.toHaveBeenCalled();
  });

  // What the screen still awaits, such as a ride that is kept, may not go
  // anywhere once the visitor chose Back: the step back comes later.
  it("tells the screen it is left as soon as Back goes back in the history", () => {
    reload("/app/rides/new", { from: "/app", steps: 1 });
    expect(stillOn()).toEqual(["new ride: true"]);

    backLink("/app");
    expect(stillOn()).toEqual(["new ride: false"]);
  });

  // A jump within the screen, such as the skip link to the content, is a
  // step of its own that the browser keeps without what the router kept.
  // The way back stays, one step further.
  it.each(["popstate", "hashchange"])("stays over a jump within the screen, one step further, heard by %s", (heard) => {
    const back = reload("/app/rides/new", { from: "/app", steps: 1 });
    // The browser makes the jump of the link a step of its own.
    expect(click("/app/rides/new#main")).toBe(true);
    history.pushState(null, "", "/app/rides/new#main");
    window.dispatchEvent(heard === "popstate" ? new PopStateEvent("popstate") : new HashChangeEvent("hashchange"));

    expect(history.state).toEqual({ from: "/app", steps: 2 });
    expect(wayBack("/app/rides")).toBe("/app");
    backLink("/app");
    expect(back).toHaveBeenCalledExactlyOnceWith(2);
  });

  it("counts each jump within the screen, and the steps back within it", () => {
    reload("/app/rides/new", { from: "/app", steps: 1 });
    click("/app/rides/new#main");
    history.pushState(null, "", "/app/rides/new#main");
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    click("/app/rides/new#top");
    history.pushState(null, "", "/app/rides/new#top");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(history.state).toEqual({ from: "/app", steps: 3 });

    // Back within the screen: that step has what it kept.
    history.replaceState({ from: "/app", steps: 1 }, "", "/app/rides/new");
    window.dispatchEvent(new PopStateEvent("popstate"));
    click("/app/rides/new#main");
    history.pushState(null, "", "/app/rides/new#main");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(history.state).toEqual({ from: "/app", steps: 2 });
  });

  // A jump to where the screen is takes the place of its step: the same
  // count.
  it("keeps the count for a jump to the fragment it is at", () => {
    reload("/app/rides/new#main", { from: "/app", steps: 2 });
    click("/app/rides/new#main");
    history.replaceState(null, "", "/app/rides/new#main");
    window.dispatchEvent(new PopStateEvent("popstate"));

    expect(history.state).toEqual({ from: "/app", steps: 2 });
  });

  // An earlier step at the same address, as from the history menu of the
  // browser, is another visit: it keeps what it had, nothing of this one.
  it("copies nothing into an earlier visit of the same screen", () => {
    start("/app/rides");
    click("/app");
    click("/app/rides");
    expect(history.state).toEqual({ from: "/app", steps: 1 });

    history.replaceState(null, "", "/app/rides");
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new HashChangeEvent("hashchange"));

    expect(history.state).toBeNull();
    expect(wayBack("/app/stats")).toBe("/app/stats");
  });

  // Two visits of one screen at one address, as from the history menu of
  // the browser: the screen is not drawn again, so what is typed stays,
  // but its links that go back follow the way back of the step on show.
  it("leads the links that go back of the screen on show along with a step to another visit of it", () => {
    reload("/app/rides/new", { from: "/app", steps: 1 });
    const back = buttonLink({ label: "Terug", href: "/app", back: "/app/rides" });
    const cancel = buttonLink({ label: "Annuleren", href: "/app", back: "/app/rides" });
    const other = buttonLink({ label: "Naar de startpagina", href: "/" });
    document.body.append(back, cancel, other);
    const hrefs = () => [back, cancel, other].map((link) => link.getAttribute("href"));

    history.replaceState(null, "", "/app/rides/new");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(hrefs()).toEqual(["/app/rides", "/app/rides", "/"]);

    history.replaceState({ from: "/app", steps: 1 }, "", "/app/rides/new");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(hrefs()).toEqual(["/app", "/app", "/"]);
    expect(stillOn()).toEqual(["new ride: true"]);
  });

  // The own place of a link is the one its block got, never what the page
  // says now, which a script could have changed.
  it("leads a link that goes back to the own place it was made with", () => {
    reload("/app/rides/new", { from: "/app", steps: 1 });
    const back = buttonLink({ label: "Terug", href: "/app", back: "/app/rides" });
    back.setAttribute("data-back", "/app");
    document.body.append(back);

    history.replaceState(null, "", "/app/rides/new");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(back.getAttribute("href")).toBe("/app/rides");
  });

  // A fragment typed in the address bar is no link of the page: the router
  // keeps nothing for it, and Back goes to the screen's own place.
  it("keeps nothing for a jump no link asked for", () => {
    reload("/app/rides/new", { from: "/app", steps: 1 });
    history.pushState(null, "", "/app/rides/new#main");
    window.dispatchEvent(new PopStateEvent("popstate"));

    expect(history.state).toBeNull();
    expect(wayBack("/app/rides")).toBe("/app/rides");
  });

  it("keeps nothing over a jump within a screen opened otherwise", () => {
    reload("/app/rides/new", null);
    history.pushState(null, "", "/app/rides/new#main");
    window.dispatchEvent(new PopStateEvent("popstate"));

    expect(history.state).toBeNull();
    expect(wayBack("/app/rides")).toBe("/app/rides");
  });

  // Only what the router itself keeps: a whole number of steps that a
  // history can hold.
  it.each([0, -1, 1.5, 101, "1", null])("takes no way back with %j steps", (steps) => {
    const back = reload("/app/rides/new", { from: "/app", steps });

    expect(wayBack("/app/rides")).toBe("/app/rides");
    backLink("/app/rides");
    expect(back).not.toHaveBeenCalled();
  });

  // Without a screen to go back to, Back goes to its own place as a step of
  // its own, which keeps nothing: Back there then goes to that screen's own
  // place, never round in a circle.
  it("goes to the screen's own place otherwise, and keeps no way back for that step", () => {
    const back = reload("/app/rides/new", null);

    expect(backLink("/app/rides")).toBe(false);
    expect(back).not.toHaveBeenCalled();
    expect(location.pathname).toBe("/app/rides");
    expect(wayBack("/app")).toBe("/app");
  });

  it("keeps none for a step a screen takes by itself, as after saving", () => {
    start("/app/rides");
    click("/app/rides/new");
    router?.go("/app");

    expect(wayBack("/app/rides")).toBe("/app/rides");
  });

  // An address that only sends on keeps where the visitor came from.
  it("stays when a screen takes the place of its address", () => {
    start("/app/rides");
    click("/app");
    router?.go("/app/rides/new", { replace: true });

    expect(wayBack("/app/rides/new")).toBe("/app/rides");
  });

  it("is the step's own after the back and forward buttons of the browser", () => {
    start("/app");
    click("/app/rides");
    click("/app/rides/new");
    history.replaceState({ from: "/app", steps: 1 }, "", "/app/rides");
    window.dispatchEvent(new PopStateEvent("popstate"));

    expect(wayBack("/app/x")).toBe("/app");
  });

  it("is the screen's own place once the router is stopped", () => {
    reload("/app/rides/new", { from: "/app", steps: 1 });
    router?.stop();

    expect(wayBack("/app/rides")).toBe("/app/rides");
  });
});

// What lies under /app is the app's; a path that only starts with the same
// letters is not.
describe("an address of the app", () => {
  it.each([
    ["/app", true],
    ["/app/rides", true],
    ["/app/rides/new", true],
    ["/apple", false],
    ["/", false],
    ["/v1/rides", false],
  ])("knows %s as %s", (path, ofTheApp) => {
    expect(isAppPath(path)).toBe(ofTheApp);
  });
});

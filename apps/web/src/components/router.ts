// Every screen of the app has its own address under /app, kept with the
// History API, so that a reload, a bookmark or a link shows the same screen
// and the back and forward buttons of the browser work. The server gives the
// same page at every address under /app; this picks the screen.
//
// An address is English, lower case, with hyphens between words, as in the
// API: /app/rides, /app/rides/new. It is the same in every language: the
// language comes from the browser, never from the address. An address the
// app does not know shows the not-found screen.
//
// Links stay real links, made with the shared blocks. A click on one under
// /app shows its screen without loading the page again; anything a visitor
// does to open a link elsewhere (a new tab, a new window, a download) is left
// to the browser.

// What the address of a screen is, says one rule in packages/core: sign-in
// on the server sends a browser back only to such an address.
//
// Back goes to the screen the visitor came from by a link, such as the
// statistics for a stop opened there. That screen is kept with the step in
// the history of the tab (history.state), so it holds over a reload, as the
// back button of the browser does, and Back to it is a step back in the
// history, so both go to the same place. A jump within the screen, such as
// the skip link to the content, is a step of its own that the browser keeps
// without it: the router keeps the way back there too, one step further,
// and Back goes back as many steps. Only for a jump that a link of the page
// asked for: an earlier visit of the same screen, as from the history menu
// of the browser, keeps what it had; the screen is not drawn again then, but
// its links that go back follow the way back of that step. A new load of the page, as for a tab
// of an older build, keeps the way back of its step. A step back, and a step a screen
// takes by itself (as after saving), keep none: Back then goes to the
// screen's own place, as for a screen opened from elsewhere, a bookmark or a
// new tab. Only the address of a screen of Turfer can be a way back.

import { appBase, isScreenAddress } from "@turfer/core";
import { isOwnAddress, ownPlaceOf } from "./button.ts";
import { clearToast } from "./toast.ts";

export { appBase };

// Whether a screen is still the one on show. What a screen fetched may arrive
// after the visitor went elsewhere: it then draws nothing, says nothing and
// goes nowhere.
export type Still = () => boolean;

export interface RouterOptions {
  // What each address shows: a screen fills the page. Each visit of a screen
  // gets its own still: once the visitor goes on, it says no for good.
  screens: Record<string, (still: Still) => void>;
  notFound: (still: Still) => void;
  // Whether the server runs another build than this page (build.ts). Then
  // going to another screen, also by Back, loads the page anew, with the new
  // build: the screen that is left is left anyway, and nothing typed is lost
  // that would not be. Not while a write is on its way (busy): the screen
  // that is left may still be saving, which a new load would cut in half, so
  // that step stays within the page, and the next one loads.
  outdated?: () => boolean;
  busy?: () => boolean;
  // Just before the page loads anew: what a screen says on its way to the
  // next one is kept in the tab then, and said after the load
  // (write-message.ts).
  leaving?: () => void;
  // Loads the page anew at an address of this site, in a new entry of the
  // history or in the place of this one, with the way back of that step;
  // and loads this entry anew. The browser's own.
  load?: (address: string, replace: boolean, kept: WayBack | null) => void;
  reload?: () => void;
  // So many steps back in the history of the tab. The browser's own.
  back?: (steps: number) => void;
}

export interface Router {
  // Shows the screen of the address the page was loaded at, and from then on
  // follows links and the history.
  start(): void;
  // Goes to the screen at an address under /app, as after saving something.
  // With replace it takes the place of the address it leaves, for an address
  // that only sends on: back then does not return there.
  go(address: string, options?: { replace?: boolean }): void;
  // The screen on show is left, and no other screen takes its place: sign-in
  // takes it, at the same address, once the session is gone. Its still says
  // no from then on, so that what it still awaits, such as a wipe on its way,
  // says and draws nothing over sign-in.
  leave(): void;
  stop(): void;
}

export const isAppPath = (path: string): boolean => path === appBase || path.startsWith(`${appBase}/`);

// The way back of a step in the history: the screen it came from by a link,
// and how many steps back that screen is.
export interface WayBack {
  from: string;
  steps: number;
}

// The way back of the screen on show, while a router runs: the screen the
// visitor came from by a link, or null.
let cameFrom: (() => string | null) | null = null;

// Where Back of the screen on show goes: the screen the visitor came from by
// a link, or else the screen's own place, such as the stops for a stop. The
// zone Back of every page asks this (renderPage), and so does a link that
// leaves a form unsaved.
export function wayBack(ownPlace: string): string {
  return cameFrom?.() ?? ownPlace;
}

export function createRouter({
  screens,
  notFound,
  outdated = () => false,
  busy = () => false,
  leaving = () => undefined,
  // The step is written first, with its way back, and then loaded: a load
  // of another address would lose what the history keeps for it.
  load = (address, replace, kept) => {
    if (replace) window.history.replaceState(kept, "", address);
    else window.history.pushState(kept, "", address);
    window.location.reload();
  },
  reload = () => window.location.reload(),
  back = (steps) => window.history.go(-steps),
}: RouterOptions): Router {
  const anew = () => outdated() && !busy();
  for (const address of Object.keys(screens)) {
    if (!isScreenAddress(address)) {
      throw new Error(`${address} is not the address of a screen: /app and lower-case English words with hyphens`);
    }
  }
  const known = new Map(Object.entries(screens));
  // The path and query of the screen on show.
  const here = () => `${window.location.pathname}${window.location.search}`;
  let shown = "";
  // Each visit to a screen has a number; only the latest is on show.
  let visit = 0;

  // The way back of the step on show, as the history keeps it: the screen
  // it came from (the path and query of a screen this router knows, at this
  // site, that a link of the page can take, and not the screen itself), and
  // how many steps back that screen is, a whole number from 1 to 100.
  // Anything else, also what a browser cannot read, is no way back.
  const keptBack = (): WayBack | null => {
    const state: unknown = window.history.state;
    if (typeof state !== "object" || state === null || !("from" in state) || !("steps" in state)) return null;
    const { from: kept, steps } = state;
    if (typeof kept !== "string" || !isOwnAddress(kept)) return null;
    if (typeof steps !== "number" || !Number.isInteger(steps) || steps < 1 || steps > 100) return null;
    let url: URL;
    try {
      url = new URL(kept, window.location.href);
    } catch {
      return null;
    }
    const screen = `${url.pathname}${url.search}`;
    if (url.origin !== window.location.origin || screen !== kept || !known.has(url.pathname) || screen === here()) return null;
    return { from: kept, steps };
  };
  const from = () => keptBack()?.from ?? null;
  // A jump within the screen that a link of the page asked for, such as the
  // skip link, and the way back it gets: one step further, or the same count
  // for a jump to where the screen is, which takes the place of its step.
  let jumping: { address: string; kept: WayBack } | null = null;

  const show = (moved: boolean) => {
    shown = here();
    jumping = null;
    // The screen that is left hears so first: a message of it that waited
    // for its turn then never gets it (review of Codex on #93).
    const mine = ++visit;
    // A message is about what just happened on the screen that is left. What
    // the next screen says, stays.
    if (moved) clearToast();
    (known.get(window.location.pathname) ?? notFound)(() => mine === visit);
    if (!moved) return;
    // On another screen, the keyboard and a screen reader start at its
    // content, as after loading a page.
    window.scrollTo(0, 0);
    document.getElementById("main")?.focus();
  };

  // A step by a link keeps the screen it came from, as long as a link can
  // take its address; a step that takes the place of an address keeps what
  // that address kept.
  const go = (address: string, { replace = false, cameBy = false }: { replace?: boolean; cameBy?: boolean } = {}) => {
    const url = new URL(address, window.location.href);
    if (url.origin !== window.location.origin || !isAppPath(url.pathname) || !address.startsWith("/") || address.startsWith("//")) {
      throw new Error(`A screen goes to an address under /app, not ${address}`);
    }
    const target = `${url.pathname}${url.search}${url.hash}`;
    const kept = replace ? keptBack() : cameBy && isOwnAddress(here()) ? { from: here(), steps: 1 } : null;
    if (anew()) {
      // The screen that is left hears that it is left, before the page goes.
      ++visit;
      leaving();
      return load(target, replace, kept);
    }
    if (target !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      if (replace) window.history.replaceState(kept, "", target);
      else window.history.pushState(kept, "", target);
    }
    show(true);
  };

  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!(anchor instanceof HTMLAnchorElement)) return;
    if ((anchor.target !== "" && anchor.target !== "_self") || anchor.hasAttribute("download")) return;
    const url = new URL(anchor.href, window.location.href);
    if (url.origin !== window.location.origin || !isAppPath(url.pathname)) return;
    // A jump within this screen, such as the skip link to the content: the
    // browser makes it, and the router keeps the way back for it once it is
    // made.
    if (`${url.pathname}${url.search}` === here() && url.hash !== "") {
      const kept = keptBack();
      const address = `${url.pathname}${url.search}${url.hash}`;
      const there = address === `${window.location.pathname}${window.location.search}${window.location.hash}`;
      jumping = kept === null ? null : { address, kept: { from: kept.from, steps: there ? kept.steps : kept.steps + 1 } };
      return;
    }
    event.preventDefault();
    const target = `${url.pathname}${url.search}${url.hash}`;
    // Back: a step back in the history to the screen the visitor came
    // from; else a step to the screen's own place, which keeps nothing.
    if (anchor.hasAttribute("data-back")) {
      const kept = keptBack();
      if (kept?.from !== target) return go(target);
      // The screen is left now: what it still awaits, such as a ride on
      // its way, goes nowhere before the step back comes.
      ++visit;
      back(kept.steps);
      return;
    }
    go(target, { cameBy: true });
  };

  // A jump that a link of the page asked for gets its way back once the
  // browser made it, without it. Any other change within the screen, such
  // as a step back to an earlier visit of it, keeps what it has.
  const withinScreen = () => {
    const at = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (jumping !== null && jumping.address === at && keptBack() === null) window.history.replaceState(jumping.kept, "", window.location.href);
    jumping = null;
    // Another visit of the screen, as from the history menu, has its own
    // way back. The screen stays as it is drawn, with what is typed in it;
    // its links that go back lead where this step came from, or to their
    // own place.
    const kept = from();
    for (const link of document.querySelectorAll<HTMLAnchorElement>("a[data-back]")) {
      const to = kept ?? ownPlaceOf(link);
      if (to !== undefined && isOwnAddress(to) && link.getAttribute("href") !== to) link.setAttribute("href", to);
    }
  };

  // Back from a jump within the screen stays on the same screen.
  const onHistory = () => {
    if (here() === shown) return withinScreen();
    // The browser has set the address of the entry already, with its hash.
    if (anew()) {
      ++visit;
      leaving();
      reload();
    } else show(true);
  };

  // Some browsers say a jump to a fragment only by hashchange.
  const onJump = () => {
    if (here() === shown) withinScreen();
  };

  return {
    start() {
      document.addEventListener("click", onClick);
      window.addEventListener("popstate", onHistory);
      window.addEventListener("hashchange", onJump);
      cameFrom = from;
      show(false);
    },
    go,
    leave() {
      ++visit;
    },
    stop() {
      document.removeEventListener("click", onClick);
      window.removeEventListener("popstate", onHistory);
      window.removeEventListener("hashchange", onJump);
      if (cameFrom === from) cameFrom = null;
    },
  };
}

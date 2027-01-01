// @vitest-environment happy-dom
// The other tabs of a browser (other-tabs.ts). All tabs share one session,
// so a tab that signs in changes who every tab is, while a tab that loaded
// before still holds the data of the account it loaded for. Such a tab
// sends nothing more and loads again once it is on show. Invented data
// only; e2e/tabs.spec.ts does the same with two real tabs.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, failureOf } from "../../apps/web/src/api.ts";
import type { App } from "../../apps/web/src/app.ts";
import { type OtherTabs, type OtherTabsDeps, signInMark, signingInKey, watchOtherTabs } from "../../apps/web/src/other-tabs.ts";
import { showNewRide } from "../../apps/web/src/ride-form.ts";
import { createSession } from "../../apps/web/src/sign-in.ts";
import { fieldOf, network, still, submit, t, today, type } from "./app-fixture.ts";
import { type PlayedApi, playedApi, playedFetch, playedId } from "./played-api.ts";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
});

// What a tab remembers alone, as sessionStorage.
function tabStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const kept = new Map<string, string>();
  return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value), removeItem: (key) => void kept.delete(key) };
}

// A tab of the browser: its own memory, the storage all tabs share, and
// whether it is on show.
let marks = 0;
function tab({ shown = true, own = tabStorage(), shared = (): Pick<Storage, "getItem" | "setItem"> => localStorage } = {}) {
  const at = { shown };
  const heard: (() => void)[] = [];
  const onShow: (() => void)[] = [];
  const reload = vi.fn();
  const deps: OtherTabsDeps = {
    shared,
    tab: () => own,
    newMark: () => `mark ${String(++marks)}`,
    onMark: (listener) => void heard.push(listener),
    shown: () => at.shown,
    onShown: (listener) => void onShow.push(listener),
    reload,
  };
  const tabs = watchOtherTabs(deps);
  return {
    tabs,
    reload,
    own,
    // The browser tells this tab that another one wrote the mark.
    hear: () => heard.forEach((listener) => listener()),
    show: () => {
      at.shown = true;
      onShow.forEach((listener) => listener());
    },
    // The same tab after it loaded again, or came back from elsewhere.
    again: () => tab({ shown: at.shown, own, shared }),
  };
}

const answerOf = async (tabs: OtherTabs, fetch: typeof window.fetch) => {
  const response = await tabs.guarded(fetch)("/v1/changes?since=0");
  return [response.status, await response.json()] as const;
};
const fetchOk = () => vi.fn(() => Promise.resolve(Response.json({ ok: true }))) as unknown as typeof window.fetch;

describe("a tab, while no other tab signs in", () => {
  it("is the same page, sends its requests and never loads again", async () => {
    const a = tab();
    const fetch = fetchOk();

    expect(a.tabs.same()).toBe(true);
    expect(await answerOf(a.tabs, fetch)).toEqual([200, { ok: true }]);
    a.hear();
    expect(a.tabs.same()).toBe(true);
    expect(a.reload).not.toHaveBeenCalled();
    expect(localStorage.getItem(signInMark)).toBeNull();
  });

  it("is the same page as another tab that loads beside it", () => {
    const a = tab();
    tab();

    expect(a.tabs.same()).toBe(true);
  });
});

describe("a tab, once another tab starts a sign-in", () => {
  it("loads again at once when it is on show", () => {
    const a = tab();
    const b = tab();
    b.tabs.signingIn();
    a.hear();

    expect(a.reload).toHaveBeenCalledTimes(1);
    expect(a.tabs.same()).toBe(false);
    // Once: whatever it hears or asks after that.
    a.hear();
    a.tabs.same();
    expect(a.reload).toHaveBeenCalledTimes(1);
  });

  // What a page says on its way to the next screen carries the mark, and the
  // new load says it only under the same mark (write-message.ts).
  it("gives the mark all tabs share, which a sign-in replaces", () => {
    const a = tab();
    const before = a.tabs.mark();
    tab().tabs.signingIn();

    expect(a.tabs.mark()).not.toBe(before);
    expect(a.tabs.mark()).toBe(localStorage.getItem(signInMark));
  });

  it("waits with loading again until it is on show", () => {
    const a = tab({ shown: false });
    tab().tabs.signingIn();
    a.hear();

    expect(a.reload).not.toHaveBeenCalled();
    expect(a.tabs.same()).toBe(false);
    a.show();
    expect(a.reload).toHaveBeenCalledTimes(1);
  });

  // The browser may not have told the tab, as while it was frozen: the mark
  // is looked at before every request.
  it("sends nothing more, also when it never heard: its requests are answered as to nobody", async () => {
    const a = tab({ shown: false });
    const fetch = fetchOk();
    tab().tabs.signingIn();

    expect(await answerOf(a.tabs, fetch)).toEqual([401, { code: "unauthenticated" }]);
    expect(fetch).not.toHaveBeenCalled();
    a.show();
    expect(a.reload).toHaveBeenCalledTimes(1);
  });

  it("gives its client the code of nobody signed in, so that a screen shows sign-in and a form keeps what was typed", async () => {
    const a = tab();
    const fetch = fetchOk();
    const client = createClient(a.tabs.guarded(fetch));
    tab().tabs.signingIn();

    expect(failureOf(await client.load().catch((error: unknown) => error))).toBe("unauthenticated");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("starts over too when the mark is gone, as after the data of the site was cleared", () => {
    const b = tab();
    b.tabs.signingIn();
    const a = tab();
    localStorage.clear();
    a.hear();

    expect(a.reload).toHaveBeenCalledTimes(1);
  });
});

describe("the tab that signs in", () => {
  it("replaces the mark, and stays its own page: it is the one that leaves", async () => {
    const b = tab();
    const fetch = fetchOk();
    b.tabs.signingIn();

    expect(localStorage.getItem(signInMark)).toBe(`mark ${String(marks)}`);
    expect(b.tabs.same()).toBe(true);
    expect(await answerOf(b.tabs, fetch)).toEqual([200, { ok: true }]);
    expect(b.reload).not.toHaveBeenCalled();
  });

  // Two sign-ins may run at once, and the one that started first may end
  // last: a tab that loaded in between would hold the account of the other.
  // So the tab that comes back says it once more.
  it("replaces the mark once more when it is back, so a tab that loaded meanwhile starts over as well", () => {
    const b = tab();
    b.tabs.signingIn();
    const started = localStorage.getItem(signInMark);
    const a = tab();
    expect(a.tabs.same()).toBe(true);

    const back = b.again();
    expect(localStorage.getItem(signInMark)).not.toBe(started);
    a.hear();
    expect(a.reload).toHaveBeenCalledTimes(1);
    // The tab that is back is the page of whoever signed in.
    expect(back.tabs.same()).toBe(true);
    // And says it once: a reload of it changes nothing for the others.
    expect(b.own.getItem(signingInKey)).toBeNull();
    const now = localStorage.getItem(signInMark);
    b.again();
    expect(localStorage.getItem(signInMark)).toBe(now);
  });
});

describe("a browser that refuses its storage", () => {
  const refusing = (): never => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };

  it("shares nothing, notices nothing and breaks nothing", async () => {
    const refused = watchOtherTabs({
      shared: refusing,
      tab: refusing,
      newMark: () => "a mark",
      onMark: () => undefined,
      shown: () => true,
      onShown: () => undefined,
      reload: vi.fn(),
    });
    const fetch = fetchOk();

    refused.signingIn();
    expect(refused.same()).toBe(true);
    expect(await answerOf(refused, fetch)).toEqual([200, { ok: true }]);
  });

  it("still tells the other tabs when only the memory of the tab is refused", () => {
    const a = tab();
    const b = tab({ own: { getItem: refusing, setItem: refusing, removeItem: refusing } });
    b.tabs.signingIn();
    a.hear();

    expect(a.reload).toHaveBeenCalledTimes(1);
  });
});

// The finding itself, with the real form and the real client: a ride on a
// new line between new stops, typed in a tab that loaded for one account,
// kept after another account signed in in another tab. The server keeps
// accounts apart by their rows, but a new line and new stops are nobody's
// yet: they landed in the other account.
describe("a ride typed in a tab of the account that was signed in before", () => {
  function browser(first: PlayedApi) {
    // One cookie for every tab: whoever is signed in gets every request.
    const signedIn = { api: first };
    const fetch: typeof window.fetch = (input, init) => playedFetch(signedIn.api)(input, init);
    return { signedIn, fetch };
  }
  function appIn(tabs: OtherTabs, fetch: typeof window.fetch) {
    let ids = 0;
    // As main.ts makes it: one client, whose fetch goes through the guard,
    // for the screens and for the account.
    const client = createClient(tabs.guarded(fetch));
    const app: App = {
      t,
      locale: "nl",
      session: createSession(t, { fetch, account: client, navigate: vi.fn(), path: () => "/app/rides/new", search: () => "", setSearch: vi.fn(), storage: () => sessionStorage, signingIn: tabs.signingIn, leave: vi.fn(), languages: () => ["nl-BE"] }),
      client,
      go: vi.fn(),
      search: () => "",
      today: () => today,
      now: () => "08:15",
      newId: () => playedId(900 + ++ids),
    };
    return app;
  }
  const formError = () => document.querySelector(".form__error")?.textContent;

  it("is written to neither account, and the tab loads again", async () => {
    const mine = playedApi({ today, ...network });
    const theirs = playedApi({ today });
    const { signedIn, fetch } = browser(mine);
    const a = tab();
    await showNewRide(appIn(a.tabs, fetch), still);
    type(fieldOf("Lijn"), "44");
    type(fieldOf("Van (halte)"), "Nieuwstad Plein");
    type(fieldOf("Naar (halte)"), "Nieuwstad Brug");
    type(fieldOf("Gepland vertrek"), "742");

    // Another tab signs in, as another account.
    tab().tabs.signingIn();
    signedIn.api = theirs;
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.signedOut")));
    expect(theirs.calls).toEqual([]);
    expect(mine.writes()).toEqual([]);
    expect(a.reload).toHaveBeenCalledTimes(1);
    // What was typed stays on show until the page loads again.
    expect(fieldOf("Lijn").value).toBe("44");
  });

  // Without the other tab nothing changes: the same ride is kept.
  it("is kept as ever while no other tab signs in", async () => {
    const mine = playedApi({ today, ...network });
    const { fetch } = browser(mine);
    const a = tab();
    const app = appIn(a.tabs, fetch);
    await showNewRide(app, still);
    type(fieldOf("Lijn"), "44");
    type(fieldOf("Van (halte)"), "Nieuwstad Plein");
    type(fieldOf("Naar (halte)"), "Nieuwstad Brug");
    type(fieldOf("Gepland vertrek"), "742");
    submit();

    await vi.waitFor(() => expect(app.go).toHaveBeenCalledWith("/app/rides"));
    expect(mine.state.rides).toHaveLength(1);
    expect(a.reload).not.toHaveBeenCalled();
  });
});

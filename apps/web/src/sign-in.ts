// The session of the app: every screen under /app opens through it. Someone
// who is not signed in gets sign-in with Google at that address, with a clear
// answer when the account may not get in; someone who is gets the screen,
// with sign out in the header and the theme of the account. While Turfer
// answers, the page waits with the header and the footnote in their places,
// never empty, and the screen does not wait for the account: it asks for its
// own data at the same time.
//
// After signing in the browser comes back to the address it opened: the page
// names its path, and the server sends the browser back to it if it is the
// path of a screen. After signing out the browser goes to the home page,
// which says so once.
import { Me, SessionState, type SignInRequest, SignInStart, type ThemeChoice, signInRefused } from "@turfer/core";
import type { Translator } from "@turfer/i18n";
import { setBusy } from "./components/button.ts";
import { loadingState } from "./components/loading-state.ts";
import type { OtherTabs } from "./other-tabs.ts";
import { type PageOptions, renderPage, showThemeChoice } from "./components/page.ts";
import type { Still } from "./components/router.ts";
import { text } from "./components/text.ts";
import { clearToast, closeToast, showToast } from "./components/toast.ts";
import { toggle } from "./components/toggle.ts";
import { chooseTheme, visitorPicks } from "./theme.ts";

type T = Translator["t"];

// What a tab remembers until it closes. A browser may refuse it, as some do
// with strict settings: asking for it can throw.
type TabStorage = () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
const tabStorage: TabStorage = () => window.sessionStorage;

export interface AppPageDeps {
  // For who is signed in, and for signing in and out.
  fetch: typeof fetch;
  // For the data of the account this page loaded for, as every client of
  // /v1 gets it: once another tab signed in, it sends nothing and answers
  // unauthenticated (guarded in other-tabs.ts). A theme picked in an old tab
  // then never reaches whoever is signed in now.
  accountFetch: typeof fetch;
  // Loads another page: Google, or the home page after signing out.
  navigate: (url: string) => void;
  // The address on show: its path, and its query, where sign-in puts its
  // error code.
  path: () => string;
  search: () => string;
  // Puts another query in the address on show, without loading anything.
  setSearch: (search: string) => void;
  storage: TabStorage;
  // Tells the other tabs of this browser that this one starts a sign-in:
  // whoever signs in is then who they all are (other-tabs.ts).
  signingIn: () => void;
  // Tells the router that the screen on show is left, as sign-in takes its
  // place at the same address (the router's leave): what that screen still
  // awaits then says and draws nothing over sign-in.
  leave: () => void;
}

export const browserDeps = (tabs: Pick<OtherTabs, "signingIn" | "guarded">, leave: () => void): AppPageDeps => ({
  signingIn: tabs.signingIn,
  leave,
  fetch: (input, init) => window.fetch(input, init),
  accountFetch: tabs.guarded((input, init) => window.fetch(input, init)),
  navigate: (url) => {
    window.location.assign(url);
  },
  path: () => window.location.pathname,
  search: () => window.location.search,
  setSearch: (search) => {
    window.history.replaceState(null, "", `${window.location.pathname}${search}`);
  },
  storage: tabStorage,
});

// The query an address had when sign-in started there, as path and query:
// /app/rides/edit?id=…. The server sends the browser back to the path alone.
const returnKey = "turfer.return";
// That this tab just signed out, for the home page to say.
const signedOutKey = "turfer.signed-out";

// Without storage the page works all the same: the query does not come
// back, and the home page says nothing.
function remember(storage: TabStorage, key: string, value: string): void {
  try {
    storage().setItem(key, value);
  } catch {
    // Nothing is kept.
  }
}

function forget(storage: TabStorage, key: string): void {
  try {
    storage().removeItem(key);
  } catch {
    // Nothing was kept.
  }
}

// What was kept, once: it is gone after it is read.
function recall(storage: TabStorage, key: string): string | null {
  try {
    const kept = storage().getItem(key);
    storage().removeItem(key);
    return kept;
  } catch {
    return null;
  }
}

function asQuery(params: URLSearchParams): string {
  const query = params.toString();
  return query === "" ? "" : `?${query}`;
}

// The address as sign-in left it, put right before any screen reads it. The
// code of a sign-in that did not work leaves the address, so that a reload
// does not show it again, and is handed back. The query the address had
// before sign-in returns: only at the same path, and only as a query, so
// that what a tab kept can never lead anywhere but the screen on show.
function comeBack(deps: AppPageDeps): string | null {
  const before = deps.search();
  const params = new URLSearchParams(before);
  const error = params.get("error");
  params.delete("error");
  params.delete("error_description");
  let search = asQuery(params);

  const kept = recall(deps.storage, returnKey) ?? "";
  const at = kept.indexOf("?");
  if (search === "" && at !== -1 && kept.slice(0, at) === deps.path()) search = asQuery(new URLSearchParams(kept.slice(at)));

  // An address that is right stays as it is written.
  if (error !== null || search !== asQuery(new URLSearchParams(before))) deps.setSearch(search);
  return error;
}

// The name, one text, and at most one main action: short enough for a phone
// turned sideways. Sign out has its place in the header. What goes wrong is
// said by the one system for messages, and stays until it is closed.
function render(t: T, content: Node[], options: Partial<PageOptions> = {}) {
  renderPage(t, { title: { text: t("app.name"), display: true }, content, centred: true, ...options });
}

const failed = (t: T, key: "signIn.refused" | "signIn.failed" | "signIn.unreachable") =>
  showToast({ kind: "error", text: t(key), close: t("message.close") });

const json = { accept: "application/json" };

// The settings of the account, or null when they cannot be read: the page
// then keeps the theme of this browser.
async function account(deps: AppPageDeps): Promise<Me | null> {
  try {
    const response = await deps.accountFetch("/v1/me", { headers: json });
    return response.ok ? Me.parse(await response.json()) : null;
  } catch {
    return null;
  }
}

// A theme chosen while signed in goes to the account, with the version it
// builds on. One change at a time, so that each builds on the one before.
// The account may still be on its way: the first change waits for it. When
// it cannot be read there is no version to build on, and a choice stays in
// this browser. A session that ended in the meantime, as at its limit, is
// said as such (api/client.md, part 6), never as a choice not kept, and
// every pick after it stays in this browser.
// A message about the choice shows only while the same signed-in session is
// on show (shown), on whatever screen, since the theme stands in the header of
// every screen; never over sign-in. It never pushes away an error or a
// message with an action, such as an undo that failed: it waits until that
// one is gone, and shows then if the same session is still on show. Without
// an answer, or with an error of the server, the account may have kept it
// all the same: that is "not sure" (api/client.md, part 7); "not kept" only
// after a clear refusal.
function keepInAccount(t: T, deps: AppPageDeps, me: Promise<Me | null>, { ended, shown }: { ended: () => void; shown: () => boolean }) {
  let version: number | null = null;
  let gone = false;
  // The last message about the theme: a later choice that is kept makes it
  // untrue, and closes it if it is still on show.
  let said: HTMLElement | null = null;
  let queue = me.then((settings) => {
    version = settings?.version ?? null;
  });
  const put = (theme: ThemeChoice, base: number) =>
    deps.accountFetch("/v1/me", {
      method: "PUT",
      headers: { ...json, "content-type": "application/json" },
      body: JSON.stringify({ theme, base_version: base }),
    });
  const save = async (theme: ThemeChoice) => {
    if (version === null || gone) return;
    let outcome: "refused" | "unsure";
    try {
      let response = await put(theme, version);
      // Another device changed the account after this page loaded. The
      // choice made here is newer still, so it goes on the account's version.
      if (response.status === 409) {
        // Nothing was written. When the read of the newer version fails, the
        // choice was certainly not kept: the conflict stays the answer.
        let latest: { version: number } | "ended" | null = null;
        try {
          const read = await deps.accountFetch("/v1/me", { headers: json });
          latest = read.ok ? Me.parse(await read.json()) : read.status === 401 ? "ended" : null;
        } catch {
          latest = null;
        }
        if (latest === "ended") {
          gone = true;
          ended();
          return;
        }
        if (latest !== null) {
          version = latest.version;
          response = await put(theme, version);
        }
      }
      if (response.status === 401) {
        gone = true;
        ended();
        return;
      }
      if (response.ok) {
        version = Me.parse(await response.json()).version;
        if (said) closeToast(said);
        said = null;
        return;
      }
      outcome = response.status < 500 ? "refused" : "unsure";
    } catch {
      outcome = "unsure";
    }
    if (!shown()) return;
    said = showToast({
      kind: "warning",
      text: t(outcome === "refused" ? "theme.notSaved" : "theme.notSure"),
      close: t("message.close"),
      waits: { still: shown },
    });
  };
  return (theme: ThemeChoice) => {
    queue = queue.then(() => save(theme));
  };
}

async function sessionState(deps: AppPageDeps) {
  const response = await deps.fetch("/v1/session", { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`session ${String(response.status)}`);
  return SessionState.parse(await response.json());
}

// Whoever signs in chooses how long the session lasts: on, at most 30 days;
// off, at most a day. Off until switched on, so that a shared computer gets
// the short one unless someone chooses otherwise. The server holds the limit,
// whatever this browser keeps (apps/server/src/auth/sessions.ts). The button
// says what to do, so no line stands above the switch: with one, the page no
// longer fits a phone turned sideways.
function showSignedOut(t: T, deps: AppPageDeps) {
  document.title = t("signIn.title");
  const stay = toggle({ label: t("signIn.stay"), name: "stay-signed-in", hint: t("signIn.stayHint") });
  render(t, [stay.root], {
    mainAction: {
      label: t("signIn.google"),
      onClick: (start) => {
        setBusy(start, true);
        void (async () => {
          try {
            // The screen to come back to, by its path. The server takes no
            // query, so this tab keeps it until the browser is back.
            const request: SignInRequest = { return_to: deps.path(), stay_signed_in: stay.input.checked };
            const search = deps.search();
            if (search === "") forget(deps.storage, returnKey);
            else remember(deps.storage, returnKey, `${request.return_to}${search}`);
            // Before anything can change who is signed in: the other tabs
            // stop sending what they hold for the account they loaded for.
            deps.signingIn();
            const response = await deps.fetch("/v1/auth/sign-in/social", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(request),
            });
            if (!response.ok) throw new Error(`sign-in ${String(response.status)}`);
            deps.navigate(SignInStart.parse(await response.json()).url);
          } catch {
            setBusy(start, false);
            failed(t, "signIn.failed");
          }
        })();
      },
    },
  });
}

// What a screen of someone who is signed in puts in its page: sign out in
// the header, and the theme that is kept in the account.
export type Frame = Pick<PageOptions, "signOut" | "onThemeChosen">;

export interface Session {
  // Shows the screen to someone who is signed in, and sign-in to anyone else.
  // The answer may come after the visitor went to another screen: then it
  // draws nothing, as the screen itself would not.
  open: (still: Still, screen: (frame: Frame) => void | Promise<void>) => Promise<void>;
  // For a screen that hears from the API that nobody is signed in any more,
  // as after signing out in another tab: sign-in takes its place.
  expired: () => void;
}

// On the home page: says once that this tab just signed out. The note is in
// the tab and not in the address, because the home page is kept by caches on
// the way, the same for every visitor.
export function showSignedOutMessage(t: T, storage: TabStorage = tabStorage): void {
  if (recall(storage, signedOutKey) === null) return;
  showToast({ text: t("signIn.signedOut"), close: t("message.close") });
}

export function createSession(t: T, deps: AppPageDeps): Session {
  // Kept once known, so that going from screen to screen asks only once.
  let frame: Frame | undefined;
  // Why sign-in sent the browser back without a session, if it did. Told once.
  let error = comeBack(deps);
  // A theme chosen on the page that waits, before it is known who is there.
  // For someone who is signed in it goes to the account; for anyone else it
  // stays in this browser, as on sign-in.
  let chosenWhileWaiting: ThemeChoice | null = null;

  // The session ended while a screen was on show, and only the choice of a
  // theme heard of it. The screen stays, so that what is typed in a form can
  // still be copied; the next screen asks again who is signed in, and shows
  // sign-in. A message that stays says so and offers to sign in at once.
  const ranOut = () => {
    frame = undefined;
    showToast({
      kind: "error",
      text: t("signIn.sessionEnded"),
      action: { label: t("signIn.again"), onClick: () => expired() },
      close: t("message.close"),
    });
  };

  const expired = () => {
    frame = undefined;
    // The screen is left: what it still awaits, such as a wipe on its way,
    // says and draws nothing over sign-in. A message of the screen, such as
    // the undo of a wipe, goes with it.
    deps.leave();
    clearToast();
    showSignedOut(t, deps);
  };

  const signOut = (out: HTMLButtonElement) => {
    setBusy(out, true);
    void (async () => {
      try {
        const response = await deps.fetch("/v1/auth/sign-out", { method: "POST" });
        if (!response.ok) throw new Error(`sign-out ${String(response.status)}`);
        frame = undefined;
        // On to the home page, which says that it worked. Sign out stays
        // busy until the browser is there.
        forget(deps.storage, returnKey);
        remember(deps.storage, signedOutKey, "1");
        deps.navigate("/");
      } catch {
        setBusy(out, false);
        failed(t, "signIn.unreachable");
      }
    })();
  };

  // The account answers while the screen already loads. Its theme wins, so
  // that it is the same on every device, unless the visitor picked one in the
  // meantime: that one is newer. That holds for a pick on the page that
  // waited, which goes to the account, and for a pick on any screen after it,
  // also one that draws a page of its own, such as not-found. The theme is
  // also kept in this browser, which applies it before the page is drawn the
  // next time. An answer that comes after the session ran out, or after
  // signing out, belongs to nobody any more and changes nothing.
  const frameOf = (me: Promise<Me | null>, chosenBefore: ThemeChoice | null): Frame => {
    let chosen = false;
    const picksBefore = visitorPicks();
    // Only while this signed-in session is on show, on any of its screens:
    // once sign-in or another session took its place, there is nothing to
    // say over it.
    const keep = keepInAccount(t, deps, me, {
      ended: () => {
        if (frame === built) ranOut();
      },
      shown: () => frame === built,
    });
    const choose = (theme: ThemeChoice) => {
      chosen = true;
      keep(theme);
    };
    const built: Frame = { signOut, onThemeChosen: choose };
    void me.then((settings) => {
      if (!settings || chosen || visitorPicks() !== picksBefore || frame !== built) return;
      chooseTheme(settings.theme);
      showThemeChoice(settings.theme);
    });
    if (chosenBefore !== null) choose(chosenBefore);
    return built;
  };

  return {
    expired,
    async open(still, screen) {
      if (frame) return screen(frame);

      // Who is signed in is not known yet, so neither is the screen: the
      // page waits, rather than standing empty.
      if (still()) {
        renderPage(t, {
          content: [loadingState(t("app.loading"))],
          centred: true,
          onThemeChosen: (theme) => {
            chosenWhileWaiting = theme;
          },
        });
      }
      let state;
      try {
        state = await sessionState(deps);
      } catch {
        if (!still()) return;
        // Not something that just happened but what this screen is: it stands
        // in the page.
        render(t, [text(t("signIn.unreachable"))]);
        return;
      }
      if (!still()) return;
      if (!state.signed_in) {
        chosenWhileWaiting = null;
        showSignedOut(t, deps);
        if (error !== null) failed(t, error === signInRefused ? "signIn.refused" : "signIn.failed");
        error = null;
        return;
      }
      error = null;
      frame = frameOf(account(deps), chosenWhileWaiting);
      chosenWhileWaiting = null;
      return screen(frame);
    },
  };
}

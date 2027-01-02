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
//
// A page for anyone, such as the home page or not-found, asks who is there
// too, but never shows sign-in: the header then offers the way into the app
// that fits, a link to sign in or one to the rides (one step less to sign
// in, Beslissingen 2026-12-31).
import { type Me, SessionState, type SignInRequest, SignInStart, type ThemeChoice, isScreenAddress, signInRefused, termsChanged, termsNotAccepted } from "@turfer/core";
import { type Translator, accountLocale } from "@turfer/i18n";
import { appAddress, registerAddress } from "./addresses.ts";
import { type Client, failureOf } from "./api.ts";
import { button, oneAtATime, setBusy } from "./components/button.ts";
import { loadingState } from "./components/loading-state.ts";
import type { OtherTabs } from "./other-tabs.ts";
import { type PageOptions, renderPage, showThemeChoice } from "./components/page.ts";
import type { Still } from "./components/router.ts";
import { text } from "./components/text.ts";
import { clearToast, showToast } from "./components/toast.ts";
import { toggle } from "./components/toggle.ts";
import { writeMessages } from "./components/write-message.ts";
import { type Outcome, outcomeOf } from "./outcome.ts";
import { showRegistration } from "./register.ts";
import { chooseTheme, visitorPicks } from "./theme.ts";

type T = Translator["t"];

// What a tab remembers until it closes. A browser may refuse it, as some do
// with strict settings: asking for it can throw.
type TabStorage = () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
const tabStorage: TabStorage = () => window.sessionStorage;

// The settings of the account, read and kept through the client of the app,
// and a registration (register.ts), which goes through it too.
type Account = Pick<Client, "me" | "putMe" | "signUp">;

export interface AppPageDeps {
  // For who is signed in, and for signing in and out. Never for the data of
  // the account.
  fetch: typeof fetch;
  // The settings of the account this page loaded for, through the client of
  // the app, as every write of the account: once another tab signed in, it
  // sends nothing and answers unauthenticated (guarded in other-tabs.ts),
  // and an answer of a newer build is heard (build.ts). A theme picked in an
  // old tab then never reaches whoever is signed in now.
  account: Account;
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
  // The languages of the browser, first the one it prefers: a registration
  // prefills the language of the mails from them.
  languages: () => readonly string[];
}

export const browserDeps = (tabs: Pick<OtherTabs, "signingIn">, account: Account, leave: () => void): AppPageDeps => ({
  signingIn: tabs.signingIn,
  leave,
  fetch: (input, init) => window.fetch(input, init),
  account,
  navigate: (url) => {
    window.location.assign(url);
  },
  path: () => window.location.pathname,
  search: () => window.location.search,
  setSearch: (search) => {
    window.history.replaceState(null, "", `${window.location.pathname}${search}`);
  },
  storage: tabStorage,
  languages: () => navigator.languages,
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
// said by the one system for messages, and stays until it is closed. The
// header keeps only the place of the way into the app: signing in is the
// main action here, and the header stands as on every other screen.
function render(t: T, content: Node[], options: Partial<PageOptions> = {}) {
  renderPage(t, { title: { text: t("app.name"), display: true }, content, centred: true, account: "kept", ...options });
}

const failed = (t: T, key: "signIn.refused" | "signIn.termsNotAccepted" | "signIn.failed" | "signIn.unreachable" | "signIn.tickBoth" | "signIn.termsChanged") =>
  showToast({ kind: "error", text: t(key), close: t("message.close") });

// The settings of the account, or null when they cannot be read: the page
// then keeps the theme of this browser.
const settingsOf = (account: Account): Promise<Me | null> => account.me().catch(() => null);

// A theme chosen while signed in goes to the account, through the client of
// the app, with the version it builds on. One change at a time, so that each
// builds on the one before. The account may still be on its way: the first
// change waits for it. When it cannot be read there is no version to build
// on, and a choice stays in this browser. The last choice wins: after a
// conflict it goes once more, on the account's newer version.
//
// What became of a change comes from the one table (outcome.ts), never from
// an HTTP status, and is said with the shared messages (write-message.ts),
// only while the same signed-in session is on show (shown), on whatever
// screen, since the theme stands in the header of every screen; never over
// sign-in. Each message takes the place of the one before, and a later
// choice that is kept closes it. A message about the choice never pushes
// away an error or a message with an action, such as an undo that failed:
// it waits until that one is gone (waits). Nothing offers the same choice
// again: it can be picked again in the header.
// - No answer, or one that is not of the API: the account may have kept it
//   all the same, so "not sure", a warning (api/client.md, part 7).
// - A refusal, or a conflict whose newer version cannot be read: nothing
//   was written, so "not kept", an error.
// - A newer Turfer answered: it kept the choice. The page says once that
//   Turfer was updated (main.ts), and the theme says nothing of its own.
// - The session is gone, as at its limit: said as such (part 6), never as a
//   choice not kept, in a message that stays and offers to sign in again.
//   The screen stays, so that what is typed in a form can still be copied;
//   the next screen asks again who is signed in, and shows sign-in. Every
//   pick after it stays in this browser.
function keepInAccount(
  t: T,
  account: Account,
  me: Promise<Me | null>,
  { shown, signIn, ended }: { shown: () => boolean; signIn: () => void; ended: () => void },
) {
  let version: number | null = null;
  let gone = false;
  const messages = writeMessages();
  let queue = me.then((settings) => {
    version = settings?.version ?? null;
  });
  // Another device changed the account after this page loaded. The choice
  // made here is newer still, so it goes on the account's version. Nothing
  // was written: when the read of that version fails, the conflict stays the
  // answer, unless the session is gone.
  const put = async (theme: ThemeChoice, base: number): Promise<Me> => {
    try {
      return await account.putMe({ theme, base_version: base });
    } catch (refused) {
      if (failureOf(refused) !== "version_conflict") throw refused;
      let latest: Me;
      try {
        latest = await account.me();
      } catch (error) {
        throw outcomeOf(failureOf(error)) === "signedOut" ? error : refused;
      }
      // The account's version is known from here on, also when the write
      // that follows gets no answer: the next choice builds on it.
      version = latest.version;
      return account.putMe({ theme, base_version: latest.version });
    }
  };
  const save = async (theme: ThemeChoice) => {
    if (version === null || gone) return;
    let outcome: Exclude<Outcome, "kept">;
    try {
      version = (await put(theme, version)).version;
      messages.done();
      return;
    } catch (error) {
      outcome = outcomeOf(failureOf(error));
    }
    if (outcome === "updated") {
      messages.done();
      return;
    }
    const close = t("message.close");
    if (outcome === "signedOut") {
      gone = true;
      messages.say({ outcome, text: t("signIn.sessionEnded"), close, still: shown, signIn: { label: t("signIn.again"), onClick: signIn, asked: true } });
      ended();
      return;
    }
    messages.say({ outcome, text: t(outcome === "unsure" ? "theme.notSure" : "theme.notSaved"), close, still: shown, waits: true });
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

// One start with Google, for signing in and for registering: the screen to
// come back to by its path, and the query of the address kept in this tab,
// since the server takes no query. Before anything can change who is signed
// in, the other tabs stop sending what they hold for the account they
// loaded for. Fails when the start does. A screen that was left while the
// start was on its way goes nowhere (shown): the visitor went on, and a late
// answer neither sends them to Google nor says a thing (api/client.md,
// part 5); the caller asks the same before it says that the start failed.
//
// Every start lays the same state cookie, and the way back from Google holds
// the address against it. The start of a screen that was left, answered
// late, would lay its cookie over that of a newer start, and the way back
// of that one would fail (CodeRabbit on turfer#117). So a newer start stops
// the one before it, of whatever screen: that one's answer came before the
// new start left, cookie and all, or the browser drops it.
let onItsWay: AbortController | null = null;

async function startWithGoogle(deps: AppPageDeps, request: SignInRequest, shown: () => boolean): Promise<void> {
  const search = deps.search();
  if (search === "") forget(deps.storage, returnKey);
  else remember(deps.storage, returnKey, `${request.return_to}${search}`);
  deps.signingIn();
  onItsWay?.abort();
  const stop = new AbortController();
  onItsWay = stop;
  const response = await deps.fetch("/v1/auth/sign-in/social", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
    signal: stop.signal,
  });
  if (!response.ok) throw new Error(`sign-in ${String(response.status)}`);
  const start = SignInStart.parse(await response.json());
  if (shown()) deps.navigate(start.url);
}

// Whoever signs in chooses how long the session lasts: on, at most 30 days;
// off, at most a day. Off until switched on, so that a shared computer gets
// the short one unless someone chooses otherwise. The server holds the limit,
// whatever this browser keeps (apps/server/src/auth/sessions.ts). The button
// says what to do, so no line stands above the switch: with one, the page no
// longer fits a phone turned sideways.
//
// Whoever has no account yet finds the way to register beside it, "Nog geen
// account?", a link to the screen to register (register.ts; Beslissingen
// 2027-01-01): with a password, and with Google and the two yes of step 4.1.
// A plain sign-in never carries those: the server makes a new account only
// with both, and answers terms_not_accepted otherwise
// (apps/server/src/auth/auth.ts).
function showSignedOut(t: T, deps: AppPageDeps) {
  document.title = t("signIn.title");
  const stay = toggle({ label: t("signIn.stay"), name: "stay-signed-in", hint: t("signIn.stayHint") });
  // One start at a time (oneAtATime in button.ts): ready again when it
  // fails, or when the browser brings the page back with Back.
  // Sign-in is on show as long as its button is on the page: another screen
  // draws the page anew.
  const shown = () => google.isConnected;
  const google = button({
    label: t("signIn.google"),
    onClick: () => {
      if (!starts.start(google)) return;
      startWithGoogle(deps, { return_to: deps.path(), stay_signed_in: stay.input.checked }, shown).then(
        () => starts.left(),
        () => {
          if (!shown()) return;
          starts.failed();
          failed(t, "signIn.failed");
        },
      );
    },
  });
  const starts = oneAtATime(google);
  // Beside the main action, so that the page still fits a phone turned
  // sideways: a line of its own under it did not.
  render(t, [stay.root], { mainAction: { button: google, beside: { label: t("signIn.noAccount"), href: registerAddress } } });
}

// What a screen puts in its page around its own content: for someone who is
// signed in, the way to the rides and sign-out in the header, and the theme
// that is kept in the account; for anyone else, the link to sign in.
export type Frame = Pick<PageOptions, "signOut" | "onThemeChosen" | "account">;

export interface Session {
  // Shows the screen to someone who is signed in, and sign-in to anyone else.
  // The answer may come after the visitor went to another screen: then it
  // draws nothing, as the screen itself would not.
  open: (still: Still, screen: (frame: Frame) => void | Promise<void>) => Promise<void>;
  // A page for anyone, such as the home page or not-found: drawn at once,
  // with the place of the way into the app kept, and again once it is known
  // who is there. A signed-in Turfer gets the same frame as on a screen of
  // the app; anyone else, also when Turfer cannot be reached, the link to
  // sign in. It never shows sign-in, and asks only while it does not know.
  forAnyone: (still: Still, page: (frame: Frame) => void) => Promise<void>;
  // For a screen that hears from the API that nobody is signed in any more,
  // as after signing out in another tab: sign-in takes its place. A page
  // outside the app, such as the home page, has no screen to sign in on:
  // it goes to the app, which shows sign-in.
  expired: () => void;
  // The screen to register (register.ts), for a visitor only: the page
  // waits while Turfer asks who is there, as for a screen of the app, and a
  // signed-in Turfer goes on (signedIn), without a form. When Turfer cannot
  // be reached, the form shows all the same, and sending it says so.
  register: (still: Still, signedIn: () => void) => Promise<void>;
}

// The same session, which hears once the first screen opens with someone
// signed in, before that screen draws; sign-in is no such screen. For what
// the page before a new load said on its way here (main.ts): over sign-in
// it would say nothing true (CodeRabbit on the repair).
export function onFirstScreen(session: Session, first: () => void): Session {
  let heard = false;
  return {
    ...session,
    open: (still, screen) =>
      session.open(still, (frame) => {
        if (!heard) {
          heard = true;
          first();
        }
        return screen(frame);
      }),
  };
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

  // On the page that waits: the place of the way into the app is kept, and
  // a theme chosen there is kept for whoever turns out to be there.
  const waiting: Frame = {
    account: "kept",
    onThemeChosen: (theme) => {
      chosenWhileWaiting = theme;
    },
  };
  const visitor: Frame = { account: "visitor" };

  const expired = () => {
    frame = undefined;
    // The screen is left: what it still awaits, such as a wipe on its way,
    // says and draws nothing over sign-in. A message of the screen, such as
    // the undo of a wipe, goes with it.
    deps.leave();
    clearToast();
    if (isScreenAddress(deps.path())) showSignedOut(t, deps);
    else deps.navigate(appAddress);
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
    const keep = keepInAccount(t, deps.account, me, {
      shown: () => frame === built,
      signIn: () => expired(),
      // The session ended while a screen was on show, and only the choice of
      // a theme heard of it: the next screen asks again who is signed in.
      ended: () => {
        if (frame === built) frame = undefined;
      },
    });
    const choose = (theme: ThemeChoice) => {
      chosen = true;
      keep(theme);
    };
    const built: Frame = { signOut, onThemeChosen: choose, account: "signedIn" };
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
    async register(still, signedIn) {
      if (frame) return signedIn();
      if (still()) renderPage(t, { content: [loadingState(t("app.loading"))], centred: true, ...waiting });
      let state: SessionState | null = null;
      try {
        state = await sessionState(deps);
      } catch {
        // Turfer cannot be reached: the form, whose sending says so.
      }
      if (!still()) return;
      if (frame) return signedIn();
      if (state?.signed_in) {
        // Known from here on, so that the next screen asks no more.
        frame = frameOf(settingsOf(deps.account), chosenWhileWaiting);
        chosenWhileWaiting = null;
        error = null;
        return signedIn();
      }
      chosenWhileWaiting = null;
      showRegistration(t, still, {
        client: deps.account,
        locale: accountLocale(deps.languages()),
        // A new account of Google gets the short session: no switch stands
        // beside a registration with a password, which gives none
        // (Beslissingen 2027-01-01).
        startGoogle: (agreement) => startWithGoogle(deps, { return_to: deps.path(), stay_signed_in: false, ...agreement }, still),
        startFailed: () => failed(t, "signIn.failed"),
        frame: visitor,
      });
      // Back from Google without both yes, with yeses for terms that changed
      // on the way, or refused: said once.
      if (error !== null) {
        failed(
          t,
          error === termsNotAccepted ? "signIn.tickBoth" : error === termsChanged ? "signIn.termsChanged" : error === signInRefused ? "signIn.refused" : "signIn.failed",
        );
      }
      error = null;
    },
    async forAnyone(still, page) {
      if (frame) return page(frame);
      if (still()) page(waiting);
      let state: SessionState | null = null;
      try {
        state = await sessionState(deps);
      } catch {
        // Turfer cannot be reached: the link to sign in, whose screen says so.
      }
      if (!still()) return;
      // Another page of this tab may have learned it in the meantime.
      if (frame) return page(frame);
      if (!state?.signed_in) {
        chosenWhileWaiting = null;
        return page(visitor);
      }
      frame = frameOf(settingsOf(deps.account), chosenWhileWaiting);
      chosenWhileWaiting = null;
      return page(frame);
    },
    async open(still, screen) {
      if (frame) return screen(frame);

      // Who is signed in is not known yet, so neither is the screen: the
      // page waits, rather than standing empty.
      if (still()) renderPage(t, { content: [loadingState(t("app.loading"))], centred: true, ...waiting });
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
        if (error !== null) failed(t, error === signInRefused ? "signIn.refused" : error === termsNotAccepted ? "signIn.termsNotAccepted" : "signIn.failed");
        error = null;
        return;
      }
      error = null;
      frame = frameOf(settingsOf(deps.account), chosenWhileWaiting);
      chosenWhileWaiting = null;
      return screen(frame);
    },
  };
}

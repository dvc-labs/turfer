// The page of the app at /app. Step 3.1 brings sign-in with Google, a clear
// answer when the account may not get in, and sign out; step 3.3 the theme
// of the account. The rides follow in later steps.
import { Me, SessionState, SignInStart, type ThemeChoice, signInRefused } from "@turfer/core";
import type { Translator } from "@turfer/i18n";
import { button } from "./components/button.ts";
import { notice } from "./components/notice.ts";
import { showToast } from "./components/toast.ts";
import { el } from "./dom.ts";
import { type PageOptions, renderPage } from "./layout.ts";
import { chooseTheme } from "./theme.ts";

type T = Translator["t"];

export interface AppPageDeps {
  fetch: typeof fetch;
  // Leaves for another site, such as Google.
  navigate: (url: string) => void;
  // The query of the address, where sign-in puts its error code.
  search: string;
  // Takes that code out of the address, so a reload does not show it again.
  forgetSearch: () => void;
}

const browserDeps = (): AppPageDeps => ({
  fetch: (input, init) => window.fetch(input, init),
  navigate: (url) => {
    window.location.assign(url);
  },
  search: window.location.search,
  forgetSearch: () => {
    window.history.replaceState(null, "", window.location.pathname);
  },
});

// The title, then one text or one message, then one button: short enough for
// a phone turned sideways.
function render(t: T, text: Node, action?: HTMLButtonElement, options: PageOptions = {}) {
  renderPage(t, [el("h1", {}, t("app.name")), text, ...(action ? [action] : [])], options);
}

const json = { accept: "application/json" };

// The settings of the account, or null when they cannot be read: the page
// then keeps the theme of this browser.
async function account(deps: AppPageDeps): Promise<Me | null> {
  try {
    const response = await deps.fetch("/v1/me", { headers: json });
    return response.ok ? Me.parse(await response.json()) : null;
  } catch {
    return null;
  }
}

// A theme chosen while signed in goes to the account, with the version it
// builds on. One change at a time, so that each builds on the one before.
function keepInAccount(t: T, deps: AppPageDeps, me: Me) {
  let version = me.version;
  let queue = Promise.resolve();
  const put = (theme: ThemeChoice) =>
    deps.fetch("/v1/me", {
      method: "PUT",
      headers: { ...json, "content-type": "application/json" },
      body: JSON.stringify({ theme, base_version: version }),
    });
  const save = async (theme: ThemeChoice) => {
    try {
      let response = await put(theme);
      // Another device changed the account after this page loaded. The
      // choice made here is newer still, so it goes on the account's version.
      if (response.status === 409) {
        const latest = await account(deps);
        if (latest) {
          version = latest.version;
          response = await put(theme);
        }
      }
      if (!response.ok) throw new Error(`theme ${String(response.status)}`);
      version = Me.parse(await response.json()).version;
    } catch {
      showToast({ text: t("theme.notSaved") });
    }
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

function showSignedOut(t: T, deps: AppPageDeps, message?: Node) {
  const start = button({
    label: t("signIn.google"),
    onClick: () => {
      start.disabled = true;
      void (async () => {
        try {
          const response = await deps.fetch("/v1/auth/sign-in/social", { method: "POST" });
          if (!response.ok) throw new Error(`sign-in ${String(response.status)}`);
          deps.navigate(SignInStart.parse(await response.json()).url);
        } catch {
          showSignedOut(t, deps, notice({ kind: "error", text: t("signIn.failed") }));
        }
      })();
    },
  });
  // A message takes the place of the introduction.
  render(t, message ?? el("p", {}, t("signIn.intro")), start);
}

function showSignedIn(t: T, deps: AppPageDeps, me: Me | null) {
  const out = button({
    label: t("signIn.signOut"),
    onClick: () => {
      out.disabled = true;
      void (async () => {
        try {
          const response = await deps.fetch("/v1/auth/sign-out", { method: "POST" });
          if (!response.ok) throw new Error(`sign-out ${String(response.status)}`);
          showSignedOut(t, deps);
          showToast({ text: t("signIn.signedOut") });
        } catch {
          out.disabled = false;
          render(t, notice({ kind: "error", text: t("signIn.unreachable") }), out);
        }
      })();
    },
  });
  render(t, el("p", {}, t("signIn.signedIn")), out, me ? { onThemeChosen: keepInAccount(t, deps, me) } : {});
}

export async function showAppPage(t: T, deps: AppPageDeps = browserDeps()): Promise<void> {
  const error = new URLSearchParams(deps.search).get("error");
  if (error !== null) deps.forgetSearch();
  const refusal =
    error === null ? undefined : notice({ kind: "error", text: t(error === signInRefused ? "signIn.refused" : "signIn.failed") });

  let state;
  try {
    state = await sessionState(deps);
  } catch {
    render(t, notice({ kind: "error", text: t("signIn.unreachable") }));
    return;
  }
  if (!state.signed_in) {
    showSignedOut(t, deps, refusal);
    return;
  }
  // Once signed in, the theme of the account wins, so that it is the same on
  // every device. It is also kept in this browser, which applies it before
  // the page is drawn the next time.
  const me = await account(deps);
  if (me) chooseTheme(me.theme);
  showSignedIn(t, deps, me);
}

// The session of the app: every screen under /app opens through it. Someone
// who is not signed in gets sign-in with Google at that address, with a clear
// answer when the account may not get in; someone who is gets the screen,
// with sign out in the header and the theme of the account.
import { Me, SessionState, SignInStart, type ThemeChoice, signInRefused } from "@turfer/core";
import type { Translator } from "@turfer/i18n";
import { setBusy } from "./components/button.ts";
import { type PageOptions, renderPage } from "./components/page.ts";
import { text } from "./components/text.ts";
import { showToast } from "./components/toast.ts";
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

// The name, one text, and at most one main action: short enough for a phone
// turned sideways. Sign out has its place in the header. What goes wrong is
// said by the one system for messages, and stays until it is closed.
function render(t: T, content: Node, options: Partial<PageOptions> = {}) {
  renderPage(t, { title: { text: t("app.name"), display: true }, content: [content], centred: true, ...options });
}

const failed = (t: T, key: "signIn.refused" | "signIn.failed" | "signIn.unreachable") =>
  showToast({ kind: "error", text: t(key), close: t("message.close") });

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
      showToast({ kind: "warning", text: t("theme.notSaved"), close: t("message.close") });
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

function showSignedOut(t: T, deps: AppPageDeps) {
  document.title = t("signIn.title");
  render(t, text(t("signIn.intro")), {
    mainAction: {
      label: t("signIn.google"),
      onClick: (start) => {
        setBusy(start, true);
        void (async () => {
          try {
            const response = await deps.fetch("/v1/auth/sign-in/social", { method: "POST" });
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
  open: (screen: (frame: Frame) => void | Promise<void>) => Promise<void>;
  // For a screen that hears from the API that nobody is signed in any more,
  // as after signing out in another tab: sign-in takes its place.
  expired: () => void;
}

export function createSession(t: T, deps: AppPageDeps = browserDeps()): Session {
  // Kept once known, so that going from screen to screen asks only once.
  let frame: Frame | undefined;

  const frameOf = (me: Me | null): Frame => ({
    signOut: (out) => {
      setBusy(out, true);
      void (async () => {
        try {
          const response = await deps.fetch("/v1/auth/sign-out", { method: "POST" });
          if (!response.ok) throw new Error(`sign-out ${String(response.status)}`);
          frame = undefined;
          showSignedOut(t, deps);
          showToast({ text: t("signIn.signedOut"), close: t("message.close") });
        } catch {
          setBusy(out, false);
          failed(t, "signIn.unreachable");
        }
      })();
    },
    ...(me ? { onThemeChosen: keepInAccount(t, deps, me) } : {}),
  });

  return {
    expired() {
      frame = undefined;
      showSignedOut(t, deps);
    },
    async open(screen) {
      if (frame) return screen(frame);
      const error = new URLSearchParams(deps.search).get("error");
      if (error !== null) deps.forgetSearch();

      let state;
      try {
        state = await sessionState(deps);
      } catch {
        // Not something that just happened but what this screen is: it stands
        // in the page.
        render(t, text(t("signIn.unreachable")));
        return;
      }
      if (!state.signed_in) {
        showSignedOut(t, deps);
        if (error !== null) failed(t, error === signInRefused ? "signIn.refused" : "signIn.failed");
        return;
      }
      // Once signed in, the theme of the account wins, so that it is the same
      // on every device. It is also kept in this browser, which applies it
      // before the page is drawn the next time.
      const me = await account(deps);
      if (me) chooseTheme(me.theme);
      frame = frameOf(me);
      return screen(frame);
    },
  };
}

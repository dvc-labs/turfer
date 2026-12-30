// Entry point of the web app, in the visitor's language and theme: the
// coming-soon page at /, which also says that someone just signed out, the
// screens of the app under /app, each at its own address, and the not-found
// screen at any other address the server sends this page for.
import "./components/styles.ts";
import { createTranslator, pickLocale } from "@turfer/i18n";
import { appAddress } from "./addresses.ts";
import { createClient } from "./api.ts";
import type { App } from "./app.ts";
import { watchBuild } from "./build.ts";
import { renderPage } from "./components/page.ts";
import { type Router, createRouter, isAppPath } from "./components/router.ts";
import { text } from "./components/text.ts";
import { showToast } from "./components/toast.ts";
import { showNotFound } from "./not-found.ts";
import { watchOtherTabs } from "./other-tabs.ts";
import { appScreens } from "./screens.ts";
import { browserDeps, createSession, showSignedOutMessage } from "./sign-in.ts";
import { applyTheme, followSystem } from "./theme.ts";

const { locale, t } = createTranslator(pickLocale(navigator.languages));
document.documentElement.lang = locale;

applyTheme();
followSystem();

// A ride's day and times are as on the clock in Brussels, wherever the
// visitor is. Read from Date.now(), the one clock a test can set.
const inBrussels = () => Temporal.Instant.fromEpochMilliseconds(Date.now()).toZonedDateTimeISO("Europe/Brussels");

function startApp(): void {
  // The client holds the data of the account this page loaded for. Once
  // another tab signs in, it sends nothing more, and the page loads again.
  const tabs = watchOtherTabs();
  // Once the server runs another build than this page, the page says so in
  // a message that stays, and the next screen loads the page anew.
  const build = watchBuild();
  // One client for the screens and for the settings of the account, such as
  // the theme in the header: every write of the account goes through it.
  const client = createClient(tabs.guarded(build.checked((input, init) => window.fetch(input, init))), build.outdated);
  const app: App = {
    t,
    locale,
    // Sign-in that takes the place of a screen leaves that screen.
    session: createSession(t, browserDeps(tabs, client, () => router.leave())),
    client,
    go: (address, options) => router.go(address, options),
    search: () => window.location.search,
    today: () => inBrussels().toPlainDate().toString(),
    now: () => inBrussels().toPlainTime().toString({ smallestUnit: "minute" }),
    newId: () => crypto.randomUUID(),
  };
  const router: Router = createRouter({ ...appScreens(app), outdated: build.outdated, busy: app.client.writing });
  build.onOutdated(() =>
    showToast({
      kind: "warning",
      lasting: true,
      text: t("app.outdated"),
      // A save on its way finishes first: a new load would cut it in half.
      action: { label: t("app.reload"), onClick: () => void app.client.settled().then(() => window.location.reload()) },
      close: t("message.close"),
    }),
  );
  router.start();
}

if (isAppPath(window.location.pathname)) {
  startApp();
} else if (window.location.pathname === "/") {
  document.title = t("comingSoon.title");
  renderPage(t, {
    title: { text: t("app.name"), label: t("comingSoon.label"), display: true },
    content: [text(t("comingSoon.tagline"))],
    centred: true,
    // A link to sign in, in the menu (wish (b) of 2026-12-30). Until 7.6 the
    // app stands behind Cloudflare Access on production, so a stranger who
    // follows it meets the window of Access.
    signIn: appAddress,
  });
  showSignedOutMessage(t);
} else {
  showNotFound(t);
}

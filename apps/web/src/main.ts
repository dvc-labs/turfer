// Entry point of the web app, in the visitor's language and theme: the
// coming-soon page at /, which also says that someone just signed out, the
// screens of the app under /app, each at its own address, and the not-found
// screen at any other address the server sends this page for.
import "./components/styles.ts";
import { createTranslator, pickLocale } from "@turfer/i18n";
import { createClient } from "./api.ts";
import type { App } from "./app.ts";
import { renderPage } from "./components/page.ts";
import { type Router, createRouter, isAppPath } from "./components/router.ts";
import { text } from "./components/text.ts";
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
  const app: App = {
    t,
    locale,
    session: createSession(t, browserDeps(tabs)),
    client: createClient(tabs.guarded((input, init) => window.fetch(input, init))),
    go: (address, options) => router.go(address, options),
    search: () => window.location.search,
    today: () => inBrussels().toPlainDate().toString(),
    now: () => inBrussels().toPlainTime().toString({ smallestUnit: "minute" }),
    newId: () => crypto.randomUUID(),
  };
  const router: Router = createRouter(appScreens(app));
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
  });
  showSignedOutMessage(t);
} else {
  showNotFound(t);
}

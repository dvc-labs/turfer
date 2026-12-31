// Entry point of the web app, in the visitor's language and theme: the
// coming-soon page at /, which also says that someone just signed out, the
// screens of the app under /app, each at its own address, and the not-found
// screen at any other address the server sends this page for. Every page
// asks who is there, so its header offers the way into the app that fits.
import "./components/styles.ts";
import { createTranslator, pickLocale } from "@turfer/i18n";
import { createClient } from "./api.ts";
import type { App } from "./app.ts";
import { watchBuild } from "./build.ts";
import { type Router, createRouter, isAppPath } from "./components/router.ts";
import { showToast } from "./components/toast.ts";
import { keepWhatIsSaid, sayKept, takeWhatWasKept } from "./components/write-message.ts";
import { showHome } from "./home.ts";
import { showNotFound } from "./not-found.ts";
import { watchOtherTabs } from "./other-tabs.ts";
import { appScreens } from "./screens.ts";
import { browserDeps, createSession, onFirstScreen } from "./sign-in.ts";
import { applyTheme, followSystem } from "./theme.ts";

const { locale, t } = createTranslator(pickLocale(navigator.languages));
document.documentElement.lang = locale;

applyTheme();
followSystem();

// A ride's day and times are as on the clock in Brussels, wherever the
// visitor is. Read from Date.now(), the one clock a test can set.
const inBrussels = () => Temporal.Instant.fromEpochMilliseconds(Date.now()).toZonedDateTimeISO("Europe/Brussels");

// The client holds the data of the account this page loaded for. Once
// another tab signs in, it sends nothing more, and the page loads again.
const tabs = watchOtherTabs();
// Once the server runs another build than this page, the page says so in
// a message that stays, and the next screen loads the page anew.
const build = watchBuild();
// One client for the screens and for the settings of the account, such as
// the theme in the header: every write of the account goes through it.
const client = createClient(tabs.guarded(build.checked((input, init) => window.fetch(input, init))), build.outdated);
build.onOutdated(() =>
  showToast({
    kind: "warning",
    lasting: true,
    text: t("app.outdated"),
    // A save on its way finishes first: a new load would cut it in half.
    action: { label: t("app.reload"), onClick: () => void client.settled().then(() => window.location.reload()) },
    close: t("message.close"),
  }),
);

function startApp(): void {
  // What the page before this load said on its way to this screen, taken
  // once: said when the first screen opens with a session, and only if no
  // tab signed in since, never over sign-in (write-message.ts).
  const kept = takeWhatWasKept();
  const session = createSession(t, browserDeps(tabs, client, () => router.leave()));
  const app: App = {
    t,
    locale,
    // Sign-in that takes the place of a screen leaves that screen.
    session: kept === null ? session : onFirstScreen(session, () => kept.mark === tabs.mark() && sayKept(kept, t("message.close"))),
    client,
    go: (address, options) => router.go(address, options),
    search: () => window.location.search,
    today: () => inBrussels().toPlainDate().toString(),
    now: () => inBrussels().toPlainTime().toString({ smallestUnit: "minute" }),
    newId: () => crypto.randomUUID(),
  };
  const router: Router = createRouter({ ...appScreens(app), outdated: build.outdated, busy: app.client.writing, leaving: () => keepWhatIsSaid(tabs.mark()) });
  router.start();
}

if (isAppPath(window.location.pathname)) {
  startApp();
} else {
  // A page outside the app has no screen to leave.
  const session = createSession(t, browserDeps(tabs, client, () => undefined));
  if (window.location.pathname === "/") void showHome(t, session);
  else void session.forAnyone(() => true, (frame) => showNotFound(t, frame));
}

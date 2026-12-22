// Entry point of the web app, in the visitor's language and theme: the
// coming-soon page at /, which also says that someone just signed out, the
// screens of the app under /app, each at its own address, and the not-found
// screen at any other address the server sends this page for.
import "./components/styles.ts";
import { createTranslator, pickLocale } from "@turfer/i18n";
import { createClient } from "./api.ts";
import type { App, Still } from "./app.ts";
import { renderPage } from "./components/page.ts";
import { type Router, appBase, createRouter, isAppPath } from "./components/router.ts";
import { text } from "./components/text.ts";
import { showNotFound } from "./not-found.ts";
import { showNewRide, showRideEdit } from "./ride-form.ts";
import { editRideAddress, newRideAddress, ridesAddress, showRides } from "./rides.ts";
import { createSession, showSignedOutMessage } from "./sign-in.ts";
import { applyTheme, followSystem } from "./theme.ts";

const { locale, t } = createTranslator(pickLocale(navigator.languages));
document.documentElement.lang = locale;

applyTheme();
followSystem();

// A ride's day and times are as on the clock in Brussels, wherever the
// visitor is. Read from Date.now(), the one clock a test can set.
const inBrussels = () => Temporal.Instant.fromEpochMilliseconds(Date.now()).toZonedDateTimeISO("Europe/Brussels");

function startApp(): void {
  // Each visit to a screen has a number: what a screen fetched may arrive
  // after the visitor went on, and then draws nothing.
  let visit = 0;
  const screen = (show: (still: Still) => void) => () => {
    const mine = ++visit;
    show(() => mine === visit);
  };
  const app: App = {
    t,
    locale,
    session: createSession(t),
    client: createClient((input, init) => window.fetch(input, init)),
    go: (address, options) => router.go(address, options),
    search: () => window.location.search,
    today: () => inBrussels().toPlainDate().toString(),
    now: () => inBrussels().toPlainTime().toString({ smallestUnit: "minute" }),
    newId: () => crypto.randomUUID(),
  };
  const router: Router = createRouter({
    screens: {
      // Sign-in comes back here. Someone who is signed in goes on to the
      // rides, which take the place of this address.
      [appBase]: screen((still) => {
        void app.session.open(() => {
          if (still()) router.go(ridesAddress, { replace: true });
        });
      }),
      [ridesAddress]: screen((still) => void showRides(app, still)),
      [newRideAddress]: screen((still) => void showNewRide(app, still)),
      [editRideAddress]: screen((still) => void showRideEdit(app, still)),
    },
    notFound: screen(() => showNotFound(t)),
  });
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

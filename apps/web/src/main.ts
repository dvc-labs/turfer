// Entry point of the web app, in the visitor's language and theme: the
// coming-soon page at /, the screens of the app under /app, each at its own
// address, and the not-found screen at any other address the server sends
// this page for.
import "./components/styles.ts";
import { createTranslator, pickLocale } from "@turfer/i18n";
import { renderPage } from "./components/page.ts";
import { createRouter, isAppPath } from "./components/router.ts";
import { text } from "./components/text.ts";
import { showNotFound } from "./not-found.ts";
import { showAppPage } from "./sign-in.ts";
import { applyTheme, followSystem } from "./theme.ts";

const { locale, t } = createTranslator(pickLocale(navigator.languages));
document.documentElement.lang = locale;

applyTheme();
followSystem();

if (isAppPath(window.location.pathname)) {
  createRouter({
    screens: {
      "/app": () => {
        document.title = t("signIn.title");
        void showAppPage(t);
      },
    },
    notFound: () => showNotFound(t),
  }).start();
} else if (window.location.pathname === "/") {
  document.title = t("comingSoon.title");
  renderPage(t, {
    title: { text: t("app.name"), label: t("comingSoon.label"), display: true },
    content: [text(t("comingSoon.tagline"))],
    centred: true,
  });
} else {
  showNotFound(t);
}

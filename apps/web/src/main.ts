// Entry point of the web app, in the visitor's language and theme: the
// coming-soon page, and at /app the page of the app with sign-in.
import "./components/styles.ts";
import { createTranslator, pickLocale } from "@turfer/i18n";
import { renderPage } from "./components/page.ts";
import { text } from "./components/text.ts";
import { showAppPage } from "./sign-in.ts";
import { applyTheme, followSystem } from "./theme.ts";

const { locale, t } = createTranslator(pickLocale(navigator.languages));
document.documentElement.lang = locale;

applyTheme();
followSystem();

if (window.location.pathname === "/app") {
  document.title = t("signIn.title");
  void showAppPage(t);
} else {
  document.title = t("comingSoon.title");
  renderPage(t, {
    title: { text: t("app.name"), label: t("comingSoon.label"), display: true },
    content: [text(t("comingSoon.tagline"))],
    centred: true,
  });
}

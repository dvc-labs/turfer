// Entry point of the web app, in the visitor's language and theme: the
// coming-soon page, and at /app the page of the app with sign-in.
import "./styles/tokens.css";
import "./styles/fonts.css";
import "./styles/base.css";
import { createTranslator, pickLocale } from "@turfer/i18n";
import { el } from "./dom.ts";
import { renderPage } from "./layout.ts";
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
  renderPage(t, [
    el("p", { class: "label" }, t("comingSoon.label")),
    el("h1", {}, t("app.name")),
    el("p", {}, t("comingSoon.tagline")),
  ]);
}

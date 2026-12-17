// Entry point of the web app. For now it shows the coming-soon page on the
// skeleton, in the visitor's language and theme.
import "./styles/tokens.css";
import "./styles/fonts.css";
import "./styles/base.css";
import { createTranslator, pickLocale } from "@turfer/i18n";
import { el } from "./dom.ts";
import { renderPage } from "./layout.ts";
import { applyTheme, followSystem } from "./theme.ts";

const { locale, t } = createTranslator(pickLocale(navigator.languages));
document.documentElement.lang = locale;
document.title = t("comingSoon.title");

applyTheme();
followSystem();

renderPage(t, [
  el("p", { class: "label" }, t("comingSoon.label")),
  el("h1", {}, t("app.name")),
  el("p", {}, t("comingSoon.tagline")),
]);

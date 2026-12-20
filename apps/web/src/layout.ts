// The skeleton of every page: a skip link, a header with the name (a link to
// the home page) and the theme choice, the content, and the footnote about
// De Lijn.
import { themeChoices } from "@turfer/core";
import type { Translator } from "@turfer/i18n";
import { choiceGroup } from "./components/choice-group.ts";
import { el } from "./dom.ts";
import { chooseTheme, storedChoice, type ThemeChoice } from "./theme.ts";

function themeControl(t: Translator["t"]): HTMLElement {
  return choiceGroup<ThemeChoice>({
    legend: t("theme.label"),
    name: "theme",
    options: themeChoices.map((choice) => ({ value: choice, label: t(`theme.choice.${choice}`) })),
    value: storedChoice(),
    onChange: (choice) => {
      chooseTheme(choice);
    },
  });
}

export function renderPage(t: Translator["t"], content: Node[]): void {
  document.body.replaceChildren(
    el("a", { class: "skip-link", attrs: { href: "#main" } }, t("app.skipToContent")),
    el("header", { class: "page-header" }, el("a", { class: "brand", attrs: { href: "/" } }, t("app.name")), themeControl(t)),
    el("main", { attrs: { id: "main", tabindex: "-1" } }, ...content),
    el("footer", { class: "page-footer" }, el("p", {}, t("footer.notAffiliated"))),
  );
}

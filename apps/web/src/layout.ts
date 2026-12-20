// The skeleton of every page: a skip link, a header with the name (a link to
// the home page) and the theme choice, the content, and the footnote about
// De Lijn.
import { themeChoices } from "@turfer/core";
import type { Translator } from "@turfer/i18n";
import { choiceGroup } from "./components/choice-group.ts";
import { el } from "./dom.ts";
import { chooseTheme, storedChoice, type ThemeChoice } from "./theme.ts";

export interface PageOptions {
  // After the visitor picks a theme: a signed-in Turfer keeps it in the
  // account as well, so that it holds on every device.
  onThemeChosen?: (choice: ThemeChoice) => void;
}

function themeControl(t: Translator["t"], { onThemeChosen }: PageOptions): HTMLElement {
  return choiceGroup<ThemeChoice>({
    legend: t("theme.label"),
    name: "theme",
    options: themeChoices.map((choice) => ({ value: choice, label: t(`theme.choice.${choice}`) })),
    value: storedChoice(),
    onChange: (choice) => {
      chooseTheme(choice);
      onThemeChosen?.(choice);
    },
  });
}

export function renderPage(t: Translator["t"], content: Node[], options: PageOptions = {}): void {
  document.body.replaceChildren(
    el("a", { class: "skip-link", attrs: { href: "#main" } }, t("app.skipToContent")),
    el("header", { class: "page-header" }, el("a", { class: "brand", attrs: { href: "/" } }, t("app.name")), themeControl(t, options)),
    el("main", { attrs: { id: "main", tabindex: "-1" } }, ...content),
    el("footer", { class: "page-footer" }, el("p", {}, t("footer.notAffiliated"))),
  );
}

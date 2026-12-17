// The skeleton of every page: a skip link, a header with the name and the
// theme choice, the content, and the footnote about De Lijn.
import { themeChoices } from "@turfer/core";
import type { Translator } from "@turfer/i18n";
import { el, uniqueId } from "./dom.ts";
import { chooseTheme, storedChoice, type ThemeChoice } from "./theme.ts";

function themeControl(t: Translator["t"]): HTMLElement {
  const id = uniqueId("theme");
  const current = storedChoice();
  const select = el(
    "select",
    { attrs: { id, name: "theme" } },
    ...themeChoices.map((choice) =>
      el("option", { attrs: { value: choice, ...(choice === current ? { selected: "" } : {}) } }, t(`theme.choice.${choice}`)),
    ),
  );
  select.addEventListener("change", () => {
    chooseTheme(select.value as ThemeChoice);
  });
  return el("div", { class: "theme-control" }, el("label", { attrs: { for: id } }, t("theme.label")), select);
}

export function renderPage(t: Translator["t"], content: Node[]): void {
  document.body.replaceChildren(
    el("a", { class: "skip-link", attrs: { href: "#main" } }, t("app.skipToContent")),
    el("header", { class: "page-header" }, el("span", { class: "brand" }, t("app.name")), themeControl(t)),
    el("main", { attrs: { id: "main", tabindex: "-1" } }, ...content),
    el("footer", { class: "page-footer" }, el("p", {}, t("footer.notAffiliated"))),
  );
}

// The screen for an address that has nothing: one under /app that the app
// does not know, and any other address of the site. A short screen, with a
// link to the home page as its one main action.
import type { Translator } from "@turfer/i18n";
import { renderPage } from "./components/page.ts";
import { text } from "./components/text.ts";

export function showNotFound(t: Translator["t"]): void {
  document.title = t("notFound.title");
  renderPage(t, {
    title: { text: t("notFound.heading") },
    content: [text(t("notFound.text"))],
    mainAction: { label: t("notFound.home"), href: "/" },
    centred: true,
  });
}

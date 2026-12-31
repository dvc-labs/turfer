// The screen for an address that has nothing: one under /app that the app
// does not know, a ride, route or stop that is not there, and any other
// address of the site. A short screen, with a link to the home page as its
// one main action. Its frame always comes from the session: a signed-in
// Turfer gets sign-out, the theme of the account and the way to the rides,
// as on every screen (A3 of the menu review of 3.9a), anyone else the link
// to sign in. A screen that finds nothing hands on the frame it has
// (CodeRabbit on #108: it drew not-found without it).
import type { Translator } from "@turfer/i18n";
import { renderPage } from "./components/page.ts";
import { text } from "./components/text.ts";
import type { Frame } from "./sign-in.ts";

export function showNotFound(t: Translator["t"], frame: Frame): void {
  document.title = t("notFound.title");
  renderPage(t, {
    title: { text: t("notFound.heading") },
    content: [text(t("notFound.text"))],
    mainAction: { label: t("notFound.home"), href: "/" },
    centred: true,
    ...frame,
  });
}

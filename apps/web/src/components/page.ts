// The layout of every screen, with the same zones in the same order, so the
// same thing sits in the same place everywhere: a skip link; the header with
// the name (a link to the home page), sign out and the theme choice; then
// back, the title, the content and the one main action; and the footnote
// about De Lijn. A screen fills the zones; it never moves them. Back is a
// link to the address of the screen before, as is a main action that goes
// somewhere else.
import { themeChoices } from "@turfer/core";
import type { Translator } from "@turfer/i18n";
import { el } from "../dom.ts";
import { chooseTheme, storedChoice, type ThemeChoice } from "../theme.ts";
import { button, buttonLink, buttonRow } from "./button.ts";
import { choiceGroup } from "./choice-group.ts";
import { titleBlock } from "./title-block.ts";

export interface PageOptions {
  title: { text: string; label?: string; subtitle?: string; display?: boolean };
  content?: (Node | null | false)[];
  // The address of the screen before this one, such as /app/rides: always
  // left, under the header.
  back?: string;
  // The one primary button of the screen, after the content. It gets the
  // button itself, to switch it off while it works. A main action that goes
  // to another address is a link.
  mainAction?: { label: string; onClick: (button: HTMLButtonElement) => void } | { label: string; href: string };
  // Only for someone who is signed in: always in the header.
  signOut?: (button: HTMLButtonElement) => void;
  // A short screen, such as sign-in, sits in the middle of the page.
  centred?: boolean;
  // After the visitor picks a theme: a signed-in Turfer keeps it in the
  // account as well, so that it holds on every device.
  onThemeChosen?: (choice: ThemeChoice) => void;
}

type T = Translator["t"];

function themeControl(t: T, onThemeChosen: PageOptions["onThemeChosen"]): HTMLElement {
  return choiceGroup<ThemeChoice>({
    legend: t("theme.label"),
    name: "theme",
    // Four choices have to fit the header of a narrow phone, so the longest
    // one shows a short form.
    options: themeChoices.map((choice) => ({
      value: choice,
      label: t(`theme.choice.${choice}`),
      short: choice === "oled" ? t("theme.short.oled") : undefined,
    })),
    value: storedChoice(),
    onChange: (choice) => {
      chooseTheme(choice);
      onThemeChosen?.(choice);
    },
  });
}

export function renderPage(t: T, { title, content = [], back, mainAction, signOut, centred = false, onThemeChosen }: PageOptions): void {
  const out = signOut ? button({ label: t("signIn.signOut"), kind: "text", size: "compact", onClick: () => signOut(out as HTMLButtonElement) }) : null;
  const main = !mainAction
    ? null
    : "href" in mainAction
      ? buttonLink({ label: mainAction.label, href: mainAction.href })
      : button({ label: mainAction.label, onClick: () => mainAction.onClick(main as HTMLButtonElement) });
  const shown = content.filter((node): node is Node => Boolean(node));

  // A message on show stays, after the page as before: a screen that is
  // drawn again, such as a list once it has loaded, does not take it away.
  const message = document.querySelector(".toast");
  // So does the keyboard on the content, where the router put it on the way
  // to this screen: a screen that loads is drawn again once it has its data.
  const onContent = document.activeElement?.id === "main";

  document.body.replaceChildren(
    el("a", { class: "skip-link", attrs: { href: "#main" } }, t("app.skipToContent")),
    el(
      "header",
      { class: "page-header" },
      el("a", { class: "brand", attrs: { href: "/" } }, t("app.name")),
      out ? el("div", { class: "page-header__account" }, out) : null,
      el("div", { class: "page-header__theme" }, themeControl(t, onThemeChosen)),
    ),
    el(
      "main",
      { class: centred ? "page-main page-main--centred" : "page-main", attrs: { id: "main", tabindex: "-1" } },
      back ? el("div", { class: "page-back" }, buttonLink({ label: t("nav.back"), href: back, kind: "text", size: "compact" })) : null,
      titleBlock({ title: title.text, label: title.label, subtitle: title.subtitle, display: title.display }),
      shown.length > 0 ? el("div", { class: "page-content" }, ...shown) : null,
      main ? el("div", { class: "page-action" }, buttonRow(main)) : null,
    ),
    el("footer", { class: "page-footer" }, el("p", {}, t("footer.notAffiliated"))),
    ...(message ? [message] : []),
  );
  if (onContent) document.getElementById("main")?.focus();
}

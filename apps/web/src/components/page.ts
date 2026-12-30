// The layout of every screen, with the same zones in the same order, so the
// same thing sits in the same place everywhere: a skip link; the header with
// the name (a link to the home page) and the menu, which holds sign-in or
// sign-out and the theme (wish (b) of 2026-12-30); then
// back, the title, the content and the one main action; and the footnote.
// A screen fills the zones; it never moves them. Back is a link to the
// screen the visitor came from, or else to the screen's own place before
// it (wayBack in router.ts); a main action that goes somewhere else is a
// link too. What follows a wait comes in gently.
import { themeChoices } from "@turfer/core";
import type { Translator } from "@turfer/i18n";
import { el } from "../dom.ts";
import { pickTheme, storedChoice, type ThemeChoice } from "../theme.ts";
import { button, buttonLink, buttonRow } from "./button.ts";
import { choiceGroup, setChoice } from "./choice-group.ts";
import { menu, setMenuMark } from "./menu.ts";
import { wayBack } from "./router.ts";
import { themeIcon } from "./theme-icon.ts";
import { titleBlock } from "./title-block.ts";

export interface PageOptions {
  // Every screen has one. Only a page that waits to know which screen comes,
  // while Turfer asks who is signed in, has none yet.
  title?: { text: string; label?: string; subtitle?: string; display?: boolean };
  content?: (Node | null | false)[];
  // The screen's own place before it, such as /app/stops for a stop: Back
  // goes there unless the visitor came by a link from another screen, such
  // as the statistics. Always left, under the header.
  back?: string;
  // The one primary button of the screen, after the content. It gets the
  // button itself, to switch it off while it works. A main action that goes
  // to another address is a link. A form keeps with the main action of the
  // page, with cancel beside it (Beslissingen 2026-12-30, choice 1): a
  // button the form made, which sends it by its form attribute, or one that
  // calls onClick.
  mainAction?:
    | { label: string; onClick: (button: HTMLButtonElement) => void; cancel?: Cancel }
    | { label: string; href: string }
    | { button: HTMLButtonElement; cancel?: Cancel };
  // Only for someone who is signed in: first in the menu of the header.
  signOut?: (button: HTMLButtonElement) => void;
  // A link to sign in, first in the menu, such as /app on the home page. It
  // is only a link: signing in itself happens on the screen it opens.
  signIn?: string;
  // A short screen, such as sign-in, sits in the middle of the page.
  centred?: boolean;
  // After the visitor picks a theme: a signed-in Turfer keeps it in the
  // account as well, so that it holds on every device.
  onThemeChosen?: (choice: ThemeChoice) => void;
}

type T = Translator["t"];

function themeControl(t: T, onThemeChosen: PageOptions["onThemeChosen"], header: () => HTMLElement | null): HTMLElement {
  return choiceGroup<ThemeChoice>({
    legend: t("theme.label"),
    legendShown: true,
    name: "theme",
    look: "list",
    options: themeChoices.map((choice) => ({ value: choice, label: t(`theme.choice.${choice}`), icon: themeIcon(choice) })),
    value: storedChoice(),
    onChange: (choice) => {
      pickTheme(choice);
      const root = header()?.querySelector<HTMLElement>(".menu");
      if (root) setMenuMark(root, themeIcon(choice));
      onThemeChosen?.(choice);
    },
  });
}

// Gives the main action it drew, for a screen that changes it later (setKind).
// The way out of a form without keeping it: a link back, as Terug goes (its
// back names the screen's own place, as buttonLink takes it).
export interface Cancel {
  label: string;
  href: string;
  back?: string;
}

export function renderPage(t: T, { title, content = [], back, mainAction, signOut, signIn, centred = false, onThemeChosen }: PageOptions): HTMLButtonElement | HTMLAnchorElement | null {
  const out = signOut ? button({ label: t("signIn.signOut"), kind: "text", size: "compact", onClick: () => signOut(out as HTMLButtonElement) }) : null;
  const into = !out && signIn ? buttonLink({ label: t("menu.signIn"), href: signIn, kind: "text", size: "compact" }) : null;
  const main = !mainAction
    ? null
    : "button" in mainAction
      ? mainAction.button
      : "href" in mainAction
        ? buttonLink({ label: mainAction.label, href: mainAction.href })
        : button({ label: mainAction.label, onClick: () => mainAction.onClick(main as HTMLButtonElement) });
  const cancel = mainAction && "cancel" in mainAction && mainAction.cancel ? mainAction.cancel : null;
  const cancelLink = cancel ? buttonLink({ label: cancel.label, href: cancel.href, kind: "secondary", ...(cancel.back ? { back: cancel.back } : {}) }) : null;
  const shown = content.filter((node): node is Node => Boolean(node));

  // A message on show stays, after the page as before: a screen that is
  // drawn again, such as a list once it has loaded, does not take it away.
  const message = document.querySelector(".toast");
  // As does confetti that is still falling, for the milestone of a ride
  // that was kept on the way to this screen.
  const confetti = document.querySelector(".confetti");
  // So does the keyboard on the content, where the router put it on the way
  // to this screen: a screen that loads is drawn again once it has its data.
  const onContent = document.activeElement?.id === "main";
  // And the keyboard inside the content, when the screen draws the page
  // again around the same blocks, as when a preview comes: moving an element
  // takes the focus off it.
  const focused = !onContent && document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  // What comes after a wait comes in gently; a screen that is drawn again,
  // as after a ride was wiped, stays put.
  const waited = document.querySelector("main .loading-state") !== null;
  const mainClass = ["page-main", centred ? "page-main--centred" : null, waited ? "page-main--appear" : null].filter(Boolean).join(" ");

  const header: HTMLElement = el(
    "header",
    { class: "page-header" },
    el("a", { class: "brand", attrs: { href: "/" } }, t("app.name")),
    menu({ label: t("menu.label"), mark: themeIcon(storedChoice()), items: [out ?? into, themeControl(t, onThemeChosen, () => header)] }).root,
  );
  document.body.replaceChildren(
    el("a", { class: "skip-link", attrs: { href: "#main" } }, t("app.skipToContent")),
    header,
    el(
      "main",
      { class: mainClass, attrs: { id: "main", tabindex: "-1" } },
      back ? el("div", { class: "page-back" }, buttonLink({ label: t("nav.back"), href: wayBack(back), kind: "text", size: "compact", back })) : null,
      title ? titleBlock({ title: title.text, label: title.label, subtitle: title.subtitle, display: title.display }) : null,
      shown.length > 0 ? el("div", { class: "page-content" }, ...shown) : null,
      main ? el("div", { class: "page-action" }, cancelLink ? buttonRow(main, cancelLink) : buttonRow(main)) : null,
    ),
    el("footer", { class: "page-footer" }, el("p", {}, t("footer.copyright"))),
    ...(message ? [message] : []),
    ...(confetti ? [confetti] : []),
  );
  if (onContent) document.getElementById("main")?.focus();
  else if (focused?.isConnected) focused.focus({ preventScroll: true });
  return main;
}

// Shows another theme as chosen in the header, and its icon on the menu, as
// when the account names its theme after the page was drawn.
export function showThemeChoice(choice: ThemeChoice): void {
  const group = document.querySelector(".page-header fieldset");
  if (group instanceof HTMLFieldSetElement) setChoice(group, choice);
  const root = document.querySelector<HTMLElement>(".page-header .menu");
  if (root) setMenuMark(root, themeIcon(choice));
}

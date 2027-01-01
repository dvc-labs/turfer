// The layout of every screen, with the same zones in the same order, so the
// same thing sits in the same place everywhere: a skip link; the header with
// the name (a link to the home page), the way into the app (one step less to
// sign in, Beslissingen 2026-12-31) and the menu, which holds sign-out and
// the theme (wish (b) of 2026-12-30); then back, the title, the content and
// the one main action; and the footnote.
// A screen fills the zones; it never moves them. Back is a link to the
// screen the visitor came from, or else to the screen's own place before
// it (wayBack in router.ts); a main action that goes somewhere else is a
// link too. What follows a wait comes in gently.
import { themeChoices } from "@turfer/core";
import type { Translator } from "@turfer/i18n";
import { appAddress, ridesAddress } from "../addresses.ts";
import { el } from "../dom.ts";
import { pickTheme, storedChoice, type ThemeChoice } from "../theme.ts";
import { accountLink } from "./account-link.ts";
import { button, buttonLink, buttonRow } from "./button.ts";
import { choiceGroup, setChoice } from "./choice-group.ts";
import { lineIcon } from "./line-icon.ts";
import { menu, menuAction, setMenuMark } from "./menu.ts";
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
  // Beside it a button of another kind may stand, such as registering with
  // Google beside registering with a password, or a link in words, such as
  // the way to register on sign-in (beside): in the row, it takes no line
  // of its own.
  mainAction?:
    | { label: string; onClick: (button: HTMLButtonElement) => void; cancel?: Cancel; beside?: Beside }
    | { label: string; href: string }
    | { button: HTMLButtonElement; cancel?: Cancel; beside?: Beside };
  // What stands under the main action: something for fewer visitors than
  // that action is for, opened by the button beside it (disclosureButton).
  // No screen has one now: registering moved to its own screen.
  below?: (Node | null | false)[];
  // Only for someone who is signed in: first in the menu of the header.
  signOut?: (button: HTMLButtonElement) => void;
  // The way into the app, in the header before the menu: for a visitor a
  // link to sign in (/app), for a signed-in Turfer one to the rides. Only a
  // link: signing in itself happens on the screen it opens. Only its place
  // ("kept") while the page asks who is there, and on sign-in, where
  // signing in is the main action: the header then stands as on every other
  // screen, also where it wraps on the narrowest phone.
  account?: "visitor" | "signedIn" | "kept";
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

// What stands beside the main action: a button the screen made, or a link
// in words that the page makes itself.
export type Beside = HTMLButtonElement | { label: string; href: string };

// Gives the main action it drew, for a screen that changes it later (setKind).
// The way out of a form without keeping it: a link back, as Terug goes (its
// back names the screen's own place, as buttonLink takes it).
export interface Cancel {
  label: string;
  href: string;
  back?: string;
}

// No name until phase 4 brings one the Turfer chooses: "Mijn ritten" for
// whoever is signed in (Beslissingen 2026-12-31).
// Each keeps the room of the other, so the link is as wide in every state.
function wayIn(t: T, account: PageOptions["account"]): HTMLAnchorElement | null {
  if (account === undefined) return null;
  const signIn = { label: t("account.signIn") };
  const rides = { label: t("account.rides"), person: true };
  if (account === "signedIn") return accountLink({ ...rides, href: ridesAddress, current: window.location.pathname === ridesAddress, room: signIn });
  return accountLink({ ...signIn, href: appAddress, kept: account === "kept", room: rides });
}

// Where the keyboard is in the header, said so that the same control of the
// header drawn anew can be found: every control in it is new then.
function inHeader(header: Element | null): string | null {
  const active = document.activeElement;
  if (!header || !(active instanceof HTMLElement) || !header.contains(active)) return null;
  if (active instanceof HTMLInputElement) return `input[value="${CSS.escape(active.value)}"]`;
  return [".brand", ".account-link", ".menu__opener", ".menu__action"].find((selector) => active.matches(selector)) ?? null;
}

// The keyboard back on a control of the header, without scrolling the page.
// The panel of the menu scrolls in itself, and drawn anew it starts at its
// top, with sign-out perhaps above the themes now: a choice put back on is
// scrolled into the panel, as the browser does when the keyboard moves
// there (CodeRabbit on #108: Dark (OLED) stood mostly out of sight on an
// iPhone SE sideways).
function focusInHeader(control: HTMLElement): void {
  control.focus({ preventScroll: true });
  const panel = control.closest<HTMLElement>(".menu__panel");
  if (!panel) return;
  const seen = (control instanceof HTMLInputElement ? control.labels?.[0] : null) ?? control;
  // What the panel shows: inside its border.
  const top = panel.getBoundingClientRect().top + panel.clientTop;
  const bottom = top + panel.clientHeight;
  const box = seen.getBoundingClientRect();
  if (box.bottom > bottom) panel.scrollTop += box.bottom - bottom;
  else if (box.top < top) panel.scrollTop -= top - box.top;
}

export function renderPage(t: T, { title, content = [], back, mainAction, below = [], signOut, account, centred = false, onThemeChosen }: PageOptions): HTMLButtonElement | HTMLAnchorElement | null {
  const out = signOut ? menuAction({ label: t("signIn.signOut"), icon: lineIcon("sign-out"), onClick: (action) => signOut(action) }) : null;
  const main = !mainAction
    ? null
    : "button" in mainAction
      ? mainAction.button
      : "href" in mainAction
        ? buttonLink({ label: mainAction.label, href: mainAction.href })
        : button({ label: mainAction.label, onClick: () => mainAction.onClick(main as HTMLButtonElement) });
  const cancel = mainAction && "cancel" in mainAction && mainAction.cancel ? mainAction.cancel : null;
  const cancelLink = cancel ? buttonLink({ label: cancel.label, href: cancel.href, kind: "secondary", ...(cancel.back ? { back: cancel.back } : {}) }) : null;
  const besideOption = mainAction && "beside" in mainAction && mainAction.beside ? mainAction.beside : null;
  const beside = besideOption === null ? null : besideOption instanceof HTMLButtonElement ? besideOption : buttonLink({ label: besideOption.label, href: besideOption.href, kind: "text" });
  const shown = content.filter((node): node is Node => Boolean(node));
  const under = below.filter((node): node is Node => Boolean(node));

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
  // The header is drawn anew too, as when it turns out who is there: a menu
  // that is open stays open, and the keyboard stays on the same control of
  // the header (CodeRabbit on #108: the menu closed under the keyboard).
  const oldHeader = document.querySelector(".page-header");
  const menuWasOpen = oldHeader?.querySelector(".menu__opener")?.getAttribute("aria-expanded") === "true";
  const headerFocus = inHeader(oldHeader);
  // What comes after a wait comes in gently; a screen that is drawn again,
  // as after a ride was wiped, stays put.
  const waited = document.querySelector("main .loading-state") !== null;
  const mainClass = ["page-main", centred ? "page-main--centred" : null, waited ? "page-main--appear" : null].filter(Boolean).join(" ");

  const theMenu = menu({ label: t("menu.label"), mark: themeIcon(storedChoice()), items: [out, themeControl(t, onThemeChosen, () => header)] });
  const header: HTMLElement = el(
    "header",
    { class: "page-header" },
    el("a", { class: "brand", attrs: { href: "/" } }, t("app.name")),
    el("div", { class: "page-header__end" }, wayIn(t, account), theMenu.root),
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
      main ? el("div", { class: "page-action" }, buttonRow(main, ...[cancelLink, beside].filter((other) => other !== null))) : null,
      under.length > 0 ? el("div", { class: "page-below" }, ...under) : null,
    ),
    el("footer", { class: "page-footer" }, el("p", {}, t("footer.copyright"))),
    ...(message ? [message] : []),
    ...(confetti ? [confetti] : []),
  );
  if (menuWasOpen) theMenu.open();
  if (onContent) document.getElementById("main")?.focus();
  else if (focused?.isConnected) focused.focus({ preventScroll: true });
  else if (headerFocus) {
    const control = header.querySelector<HTMLElement>(headerFocus);
    if (control) focusInHeader(control);
  }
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

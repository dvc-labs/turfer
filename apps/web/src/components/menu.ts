// The menu of the header (wish (b) of 2026-12-30): one button, with a mark
// such as the icon of the theme, its word ("Menu") and an arrow, that opens a
// panel of Turfer's own under it: sign-out, and the theme. Sign-in is a link
// in the header beside it (account-link.ts). One
// button fits the header of the narrowest phone, also with text at 200 %,
// where sign-out and the four themes side by side did not (M3 of the UI
// review of 3.9a). It closes with Escape, on a tap beside it, when the focus
// goes elsewhere, and once something in it is used; the keyboard is then on
// its button again. The arrows of the keyboard move through a group of
// choices and choose as they go, as in every group of radio buttons: the menu
// stays open for them, and Enter closes it.
import { el, uniqueId } from "../dom.ts";
import { popup } from "./popup.ts";

export interface MenuOptions {
  // The word on its button: "Menu".
  label: string;
  // What stands before the word, for the eye only, such as the icon of the
  // theme.
  mark?: Element;
  // What it holds, in this order: a button or a link, a group of choices.
  items: (HTMLElement | null)[];
}

export interface Menu {
  root: HTMLElement;
  opener: HTMLButtonElement;
  // Opens it as its button does, for a page drawn anew while it was open.
  open: () => void;
  close: () => void;
}

export function menu({ label, mark, items }: MenuOptions): Menu {
  const id = uniqueId("menu");
  const icon = el("span", { class: "menu__mark", attrs: { "aria-hidden": "true" } }, mark ?? null);
  const opener = el(
    "button",
    { class: "button button--secondary button--compact menu__opener", attrs: { type: "button", "aria-controls": id } },
    icon,
    el("span", {}, label),
    el("span", { class: "menu__arrow", attrs: { "aria-hidden": "true" } }),
  );
  // Each item in a part of its own, with a line between two parts.
  const panel = el("div", { class: "menu__panel", attrs: { id } }, ...items.map((item) => (item ? el("div", { class: "menu__item" }, item) : null)));
  const root = el("div", { class: "menu" }, opener, panel);
  // The room under its button, to the bottom of the screen: the stylesheet
  // keeps the panel that high at most, and lets it scroll in itself. On an
  // iPhone SE turned sideways the panel ended 18 px below the screen (A2 of
  // the menu review of 3.9a). Measured again when the screen turns.
  const fit = () => {
    const top = panel.getBoundingClientRect().top;
    panel.style.setProperty("--menu-room", `${String(Math.floor(window.innerHeight - top))}px`);
  };
  const shown = popup({ root, panel, opener, onClose: () => window.removeEventListener("resize", fit) });
  const close = () => shown.close({ focus: true });
  // The keyboard is on its button once it is open, also after a click,
  // which leaves the focus where it was (popup.ts): so Escape closes it, and
  // Tab goes on into it. Without a ring after a click with a pointer: Safari
  // gives a button no focus on a click, and drew the ring of the keyboard.
  const open = () => {
    if (shown.isOpen()) return;
    shown.open();
    fit();
    window.addEventListener("resize", fit);
  };
  opener.addEventListener("click", () => {
    if (shown.isOpen()) return shown.close();
    open();
    if (document.activeElement !== opener) opener.focus({ focusVisible: false });
  });

  // A choice closes it, unless the arrows of the keyboard made it on the way
  // through the group. Only an arrow on a choice counts: one on Afmelden
  // moves nothing, and a theme clicked after it did not close the menu
  // (found in a review of the whole code).
  let arrowing = false;
  panel.addEventListener("keydown", (event) => {
    arrowing = event.key.startsWith("Arrow") && event.target instanceof HTMLInputElement && event.target.type === "radio";
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      close();
    }
  });
  panel.addEventListener("change", () => {
    if (arrowing) arrowing = false;
    else close();
  });
  // A button or a link in it is used: the menu has done its work, and the
  // keyboard is on its button again. An action may leave the page as it is,
  // as sign-out that did not work, and then the keyboard was on a button
  // that is hidden (CodeRabbit on #104).
  panel.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("button, a")) close();
  });
  return { root, opener, open, close };
}

// Puts another mark before the word of a menu that is on show, such as the
// icon of a theme that the account named later.
export function setMenuMark(root: HTMLElement, mark: Element): void {
  root.querySelector(".menu__mark")?.replaceChildren(mark);
}

// An action in the menu, such as sign-out: a row like the choices of the
// theme, as tall as a touch, with an icon of Turfer's own before its word.
// Sign-out was small underlined text above rows of another size (A5 of the
// menu review of 3.9a). It gets the button itself, to switch it off while
// it works.
export function menuAction({ label, icon, onClick }: { label: string; icon: Element; onClick: (action: HTMLButtonElement) => void }): HTMLButtonElement {
  const action: HTMLButtonElement = el(
    "button",
    { class: "menu__action", attrs: { type: "button" }, on: { click: () => onClick(action) } },
    el("span", { class: "menu__mark", attrs: { "aria-hidden": "true" } }, icon),
    el("span", {}, label),
  );
  return action;
}

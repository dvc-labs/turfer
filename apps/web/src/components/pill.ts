// A pill for one short fact, such as the days to go, and the badge of a
// reward: filled once it is earned, an outline until then. Badges side by
// side open what each means only when asked (badgeShelf).
import { el, uniqueId } from "../dom.ts";

export function pill(content: string): HTMLElement {
  return el("span", { class: "pill" }, content);
}

export interface BadgeOptions {
  label: string;
  earned: boolean;
  // Said by a screen reader, since the colour alone tells it to the eye.
  status: string;
}

export function badge({ label, earned, status }: BadgeOptions): HTMLElement {
  return el("span", { class: earned ? "badge badge--earned" : "badge" }, label, el("span", { class: "visually-hidden" }, `, ${status}`));
}

export interface ShelfItem extends BadgeOptions {
  // What the badge means, shown under the shelf once it is tapped.
  detail: string;
}

// Badges side by side, such as the rewards, that wrap onto more lines. Each
// is a button: a tap shows its name and its text under the badges, a tap on
// another shows that one, and a second tap on the same hides it. So the
// shelf stays short, and the text is one tap away. A screen reader hears a
// button that opens its text, and the text when it shows.
export function badgeShelf({ label, items }: { label: string; items: readonly ShelfItem[] }): HTMLElement {
  const detail = el("p", { class: "badge-shelf__detail", attrs: { id: uniqueId("badge-shelf"), "aria-live": "polite" } });
  let open: HTMLButtonElement | null = null;
  const buttons: HTMLButtonElement[] = [];
  const show = (button: HTMLButtonElement, item: ShelfItem) => {
    const closing = open === button;
    for (const each of buttons) each.setAttribute("aria-expanded", "false");
    open = closing ? null : button;
    if (closing) return detail.replaceChildren();
    button.setAttribute("aria-expanded", "true");
    detail.replaceChildren(el("span", { class: "badge-shelf__name" }, item.label), `: ${item.detail}`);
  };
  for (const item of items) {
    const button = el(
      "button",
      { class: "badge-shelf__badge", attrs: { type: "button", "aria-expanded": "false", "aria-controls": detail.id }, on: { click: () => show(button, item) } },
      badge(item),
    );
    buttons.push(button);
  }
  return el(
    "div",
    { class: "badge-shelf" },
    el("ul", { class: "badge-shelf__badges", attrs: { "aria-label": label } }, ...buttons.map((button) => el("li", {}, button))),
    detail,
  );
}

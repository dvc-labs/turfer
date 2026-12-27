// A list and its rows, such as the rides: on the left a short lead (the
// day), then a title, a line of detail and the actions of that row. A long
// list shows a part at a time, with a pager to leaf through it.
import { el } from "../dom.ts";
import { button } from "./button.ts";

export interface ListOptions {
  items: HTMLLIElement[];
  // Ordered when the order means something, such as the stops of a route.
  ordered?: boolean;
  label?: string;
}

export function list({ items, ordered = false, label }: ListOptions): HTMLElement {
  return el(ordered ? "ol" : "ul", { class: "list", attrs: label ? { "aria-label": label } : {} }, ...items);
}

export interface ListRowOptions {
  title: string | (Node | string)[];
  // One line, or two under each other, such as the day of the week above
  // the date.
  lead?: string | Node | readonly [string, string];
  // One line of detail; or parts side by side that wrap with a gap, such as
  // the badges of the lines that stop at a stop.
  meta?: string | readonly (Node | string)[];
  actions?: HTMLElement[];
}

export function listRow({ title, lead, meta, actions = [] }: ListRowOptions): HTMLLIElement {
  // Read as one line: "ma 21/12".
  const leads = Array.isArray(lead) ? [el("span", {}, lead[0] as string), " ", el("span", {}, lead[1] as string)] : [lead as string | Node | undefined];
  return el(
    "li",
    { class: "list-row" },
    lead ? el("div", { class: "list-row__lead" }, ...leads) : null,
    el(
      "div",
      { class: "list-row__body" },
      el("p", { class: "list-row__title" }, ...(typeof title === "string" ? [title] : title)),
      typeof meta === "string"
        ? el("p", { class: "list-row__meta" }, meta)
        : meta
          ? el("div", { class: "list-row__meta list-row__meta--parts" }, ...meta)
          : null,
    ),
    // A part of the row of its own: on a phone it takes the whole width.
    actions.length > 0 ? el("div", { class: "list-row__actions" }, ...actions) : null,
  );
}

// Draws a list anew for a change the visitor did not make, such as a write of
// another screen that ends late, and keeps the keyboard where it was. Every
// control of the list is a new element after the drawing, so the screen names
// its controls by a key that says what each is for, such as the id of a ride
// and its action: the control with the key that had the focus gets it back,
// whatever row it stands in by then. The drawing hears which key that is, to
// leaf to the part of the list that holds it. A focus elsewhere on the page
// is left alone.
export function keepingFocus(controls: () => ReadonlyMap<string, HTMLElement>, draw: (held: string | null) => void): void {
  const held = [...controls()].find(([, control]) => control === document.activeElement)?.[0] ?? null;
  draw(held);
  if (held !== null) controls().get(held)?.focus();
}

export interface PagerOptions {
  // What is leafed through: "Bladeren door de ritten".
  label: string;
  // Where the list stands: "1 tot 8 van 23".
  position: string;
  // Without onClick there is nothing further that way: the button is off,
  // and stays in its place.
  previous: { label: string; onClick?: (() => void) | undefined };
  next: { label: string; onClick?: (() => void) | undefined };
}

export interface Pager {
  root: HTMLElement;
  previous: HTMLButtonElement;
  next: HTMLButtonElement;
}

// Leafs through a long list a part at a time: back, where it stands, on.
export function pager({ label, position, previous, next }: PagerOptions): Pager {
  const side = (way: PagerOptions["previous"]) =>
    button({ label: way.label, kind: "secondary", size: "compact", disabled: !way.onClick, ...(way.onClick ? { onClick: way.onClick } : {}) });
  const [back, on] = [side(previous), side(next)];
  return {
    root: el("nav", { class: "pager", attrs: { "aria-label": label } }, back, el("p", { class: "pager__position", attrs: { role: "status" } }, position), on),
    previous: back,
    next: on,
  };
}

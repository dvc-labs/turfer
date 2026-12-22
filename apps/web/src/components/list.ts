// A list and its rows, such as the rides: on the left a short lead (the
// day), then a title, a line of detail and the actions of that row.
import { el } from "../dom.ts";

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
  meta?: string;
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
      meta ? el("p", { class: "list-row__meta" }, meta) : null,
    ),
    // A part of the row of its own: on a phone it takes the whole width.
    actions.length > 0 ? el("div", { class: "list-row__actions" }, ...actions) : null,
  );
}

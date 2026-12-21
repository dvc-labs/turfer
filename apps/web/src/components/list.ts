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
  lead?: string | Node;
  meta?: string;
  actions?: HTMLElement[];
}

export function listRow({ title, lead, meta, actions = [] }: ListRowOptions): HTMLLIElement {
  return el(
    "li",
    { class: "list-row" },
    lead ? el("div", { class: "list-row__lead" }, lead) : null,
    el(
      "div",
      { class: "list-row__body" },
      el("p", { class: "list-row__title" }, ...(typeof title === "string" ? [title] : title)),
      meta ? el("p", { class: "list-row__meta" }, meta) : null,
      actions.length > 0 ? el("div", { class: "list-row__actions" }, ...actions) : null,
    ),
  );
}

// Text and the plainest ways to set blocks together: a paragraph, the small
// label above a title, a hint, a link, a sign, a stack, columns, a row and a
// region.
import { el } from "../dom.ts";

type Content = string | (Node | string)[];
const children = (content: Content) => (typeof content === "string" ? [content] : content);

export function text(content: Content, { soft = false }: { soft?: boolean } = {}): HTMLParagraphElement {
  return el("p", { class: soft ? "text text--soft" : "text" }, ...children(content));
}

// The small label in capitals above a title or a group.
export function label(content: string): HTMLParagraphElement {
  return el("p", { class: "label" }, content);
}

// Small print under a field or a block. A hint that changes while someone
// types, such as a distance that was worked out, is announced politely.
export function hint(content: Content, { live = false }: { live?: boolean } = {}): HTMLParagraphElement {
  return el("p", { class: "hint", attrs: live ? { role: "status" } : {} }, ...children(content));
}

export interface LinkOptions {
  label: string;
  href: string;
  // Another site learns nothing about where the visitor came from.
  external?: boolean;
}

export function link({ label: content, href, external = false }: LinkOptions): HTMLAnchorElement {
  return el("a", { class: "link", attrs: { href, ...(external ? { rel: "noopener noreferrer" } : {}) } }, content);
}

// Blocks under each other, with the same space between them everywhere.
export function stack(content: (Node | null | false)[]): HTMLDivElement {
  return el("div", { class: "stack" }, ...content);
}

// Whole blocks side by side as soon as two of them fit, such as a form next
// to a list: a wide screen is used, a phone keeps one column.
export function columns(content: (Node | null | false)[]): HTMLDivElement {
  return el("div", { class: "columns" }, ...content);
}

// Small blocks side by side, on a new line when the screen is narrow.
export function row(content: (Node | null | false)[]): HTMLDivElement {
  return el("div", { class: "row" }, ...content);
}

export interface Region {
  root: HTMLDivElement;
  show: (content: (Node | null | false)[]) => void;
}

// A place in a screen whose content changes while the screen stays, such as
// a list that is filtered or a choice that only a new line needs. It has no
// box of its own: what is in it stands in the layout around it, and an empty
// one leaves no gap.
export function region(content: (Node | null | false)[] = []): Region {
  const root = el("div", { class: "region" });
  const show = (next: (Node | null | false)[]) => root.replaceChildren(...next.filter((node): node is Node => Boolean(node)));
  show(content);
  return { root, show };
}

// A sign for the eye that a screen reader says in words, such as the arrow
// between two stops, said as "naar".
export function sign(shown: string, said: string): HTMLSpanElement {
  return el("span", {}, el("span", { attrs: { "aria-hidden": "true" } }, shown), el("span", { class: "visually-hidden" }, said));
}

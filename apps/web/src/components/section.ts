// The header of a section: its title, and a count beside it, such as
// "Ritten" and "12". A part of a section gets a smaller heading.
import { el } from "../dom.ts";

export interface SectionHeaderOptions {
  title: string;
  count?: string;
  // To name the section by its title.
  id?: string;
}

export function sectionHeader({ title, count, id }: SectionHeaderOptions): HTMLElement {
  return el(
    "div",
    { class: "section-header" },
    el("h2", { attrs: id ? { id } : {} }, title),
    count ? el("span", { class: "section-header__count" }, count) : null,
  );
}

export function subheading(title: string): HTMLHeadingElement {
  return el("h3", { class: "subheading" }, title);
}

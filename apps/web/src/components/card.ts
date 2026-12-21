// A card: one section of a screen on its own flat block. With a title it is
// a section that screen readers can jump to.
import { el, uniqueId } from "../dom.ts";
import { sectionHeader } from "./section.ts";

export interface CardOptions {
  title?: string;
  count?: string;
  children: (Node | null | false)[];
}

export function card({ title, count, children }: CardOptions): HTMLElement {
  if (!title) return el("div", { class: "card" }, ...children);
  const id = uniqueId("card");
  return el(
    "section",
    { class: "card", attrs: { "aria-labelledby": id } },
    sectionHeader({ title, id, ...(count ? { count } : {}) }),
    ...children,
  );
}

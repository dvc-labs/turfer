// A part of a screen that stays folded until someone asks for it, such as
// the stops and distances per line. A real details element, so the keyboard
// and screen readers know it.
import { el } from "../dom.ts";

export interface DisclosureOptions {
  summary: string;
  children: (Node | null | false)[];
  open?: boolean;
}

export function disclosure({ summary, children, open = false }: DisclosureOptions): HTMLDetailsElement {
  return el(
    "details",
    { class: "disclosure", attrs: open ? { open: "" } : {} },
    el("summary", {}, summary),
    el("div", { class: "disclosure__content" }, ...children),
  );
}

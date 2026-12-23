// What a block or a page shows while its content is on the way: a ring that
// turns, and a text that a screen reader says. A wait that is over within a
// moment shows nothing, and who asked for less motion sees the ring stand
// still with the text beside it (components.css).
import { el } from "../dom.ts";

export function loadingState(content: string): HTMLElement {
  return el(
    "div",
    { class: "loading-state", attrs: { role: "status" } },
    el("span", { class: "loading-state__spinner", attrs: { "aria-hidden": "true" } }),
    el("span", { class: "loading-state__text" }, content),
  );
}

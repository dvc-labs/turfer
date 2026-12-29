// A pill for one short fact, such as the days to go.
import { el } from "../dom.ts";

export function pill(content: string): HTMLElement {
  return el("span", { class: "pill" }, content);
}

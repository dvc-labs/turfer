// What a block shows while its content is on the way.
import { el } from "../dom.ts";

export function loadingState(content: string): HTMLElement {
  return el("p", { class: "loading-state", attrs: { role: "status" } }, content);
}

// A pill for one short fact, such as the days to go, and the badge of a
// reward: filled once it is earned, an outline until then.
import { el } from "../dom.ts";

export function pill(content: string): HTMLElement {
  return el("span", { class: "pill" }, content);
}

export interface BadgeOptions {
  label: string;
  earned: boolean;
  // Said by a screen reader, since the colour alone tells it to the eye.
  status: string;
}

export function badge({ label, earned, status }: BadgeOptions): HTMLElement {
  return el("span", { class: earned ? "badge badge--earned" : "badge" }, label, el("span", { class: "visually-hidden" }, `, ${status}`));
}

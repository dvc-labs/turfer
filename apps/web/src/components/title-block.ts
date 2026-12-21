// The title of a screen: the one h1, with a small label above and one line
// below. The yellow block is for the name Turfer alone, on the public page
// and at sign-in; a screen of the app has a plain title.
import { el } from "../dom.ts";
import { label as smallLabel } from "./text.ts";

export interface TitleBlockOptions {
  title: string;
  label?: string | undefined;
  subtitle?: string | undefined;
  display?: boolean | undefined;
}

export function titleBlock({ title, label, subtitle, display = false }: TitleBlockOptions): HTMLElement {
  return el(
    "div",
    { class: "title-block" },
    label ? smallLabel(label) : null,
    el("h1", { class: display ? "title title--display" : "title" }, title),
    subtitle ? el("p", { class: "title-block__subtitle" }, subtitle) : null,
  );
}

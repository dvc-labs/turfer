// What a list shows while it has nothing yet: a title, one sentence and at
// most one action, a link to where to begin, such as Nieuwe rit (M4 of the UI
// review of 3.9a). Secondary: a screen keeps one main action. In a card the
// empty list is a part of that section, so its heading is one level below
// the card's (level 3; L10 of the same review).
import { el } from "../dom.ts";
import { buttonLink } from "./button.ts";

export interface EmptyStateOptions {
  title: string;
  text: string;
  action?: { label: string; href: string };
  level?: 2 | 3;
}

export function emptyState({ title, text, action, level = 2 }: EmptyStateOptions): HTMLElement {
  return el(
    "section",
    { class: "empty-state" },
    el(level === 3 ? "h3" : "h2", {}, title),
    el("p", {}, text),
    action ? buttonLink({ label: action.label, href: action.href, kind: "secondary" }) : null,
  );
}

// What a list shows while it has nothing yet: a title, one sentence and at
// most one action.
import { el } from "../dom.ts";
import { button } from "./button.ts";

export interface EmptyStateOptions {
  title: string;
  text: string;
  action?: { label: string; onClick: () => void };
}

export function emptyState({ title, text, action }: EmptyStateOptions): HTMLElement {
  return el(
    "section",
    { class: "empty-state" },
    el("h2", {}, title),
    el("p", {}, text),
    action ? button({ label: action.label, onClick: action.onClick }) : null,
  );
}

// A short message, such as "Ride saved", with at most one action, such as
// undo. An error is announced at once; the rest when the reader is ready.
import { el } from "../dom.ts";
import { button } from "./button.ts";

export interface NoticeOptions {
  kind: "info" | "success" | "warning" | "error";
  text: string;
  action?: { label: string; onClick: () => void };
}

export function notice({ kind, text, action }: NoticeOptions): HTMLElement {
  return el(
    "div",
    { class: `notice notice--${kind}`, attrs: { role: kind === "error" ? "alert" : "status" } },
    el("p", {}, text),
    action ? button({ label: action.label, kind: "secondary", onClick: action.onClick }) : null,
  );
}

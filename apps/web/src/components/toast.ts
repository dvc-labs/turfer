// The one system for every message about what just happened, as in the
// prototype: "Rit bewaard", "Je bent afgemeld.", "Aanmelden is niet gelukt.".
// A flat block at the bottom of the screen, one at a time, with the colours
// of the page turned around. Good news goes away by itself; a warning or an
// error stays until it is closed, so nobody misses it by looking away. Every
// message has the same cross to close it. What is wrong with one field
// stands with that field, and a question is a dialog.
import { el } from "../dom.ts";
import { button, closeButton } from "./button.ts";

export interface ToastOptions {
  text: string;
  // A warning or an error stays until it is closed.
  kind?: "info" | "success" | "warning" | "error";
  // At most one action, such as undo. The message then stays a little longer.
  action?: { label: string; onClick: () => void };
  // The name of the cross: "Sluiten".
  close: string;
}

const shownMs = 2_600;
const withActionMs = 6_000;

let timer: ReturnType<typeof setTimeout> | undefined;

export function showToast({ text, kind = "info", action, close }: ToastOptions): HTMLElement {
  clearTimeout(timer);
  document.querySelector(".toast")?.remove();

  const stays = kind === "warning" || kind === "error";
  const hide = () => {
    clearTimeout(timer);
    toast.classList.remove("toast--shown");
    // A message that stays takes room at the end of the page: closed, it
    // gives that room back.
    if (stays) toast.remove();
  };
  const undo = action
    ? button({
        label: action.label,
        kind: "text",
        size: "compact",
        onClick: () => {
          hide();
          action.onClick();
        },
      })
    : null;
  const toast = el(
    "div",
    {
      class: ["toast", kind === "info" ? null : `toast--${kind}`, stays ? "toast--stays" : null].filter(Boolean).join(" "),
      // An error is announced at once; the rest when the reader is ready.
      attrs: kind === "error" ? { role: "alert" } : { role: "status", "aria-live": "polite" },
    },
    // A colour accent per kind, with a sign of its own: a check for good
    // news, an exclamation mark for a warning or an error. For the eye only:
    // the text and the way it is announced say it too.
    kind === "info"
      ? null
      : el("span", { class: `toast__mark toast__mark--${kind === "success" ? "check" : "alert"}`, attrs: { "aria-hidden": "true" } }),
    // The action goes under the text when there is no room beside it.
    el("div", { class: "toast__body" }, el("span", { class: "toast__text" }, text), undo),
    closeButton({ name: close, onClick: hide }),
  );
  document.body.append(toast);
  toast.classList.add("toast--shown");

  if (!stays) {
    // Time to read it, or to reach its button with the keyboard: it waits
    // while the pointer is on it or the focus is in it, and counts again
    // only once both have left.
    let pointerOn = false;
    let focusIn = false;
    const wait = () => {
      clearTimeout(timer);
      if (!pointerOn && !focusIn) timer = setTimeout(hide, action ? withActionMs : shownMs);
    };
    toast.addEventListener("mouseenter", () => {
      pointerOn = true;
      wait();
    });
    toast.addEventListener("mouseleave", () => {
      pointerOn = false;
      wait();
    });
    toast.addEventListener("focusin", () => {
      focusIn = true;
      wait();
    });
    toast.addEventListener("focusout", (event) => {
      // From one button of the message to the other is not leaving it.
      focusIn = event.relatedTarget instanceof Node && toast.contains(event.relatedTarget);
      wait();
    });
    wait();
  }
  return toast;
}

// Takes the message on show away, as when the visitor goes to another screen.
export function clearToast(): void {
  clearTimeout(timer);
  document.querySelector(".toast")?.remove();
}

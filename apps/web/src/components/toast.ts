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
  // About the whole page, not about what just happened on a screen, such as
  // a page that runs an older build than the server (build.ts): it stays
  // until it is closed. A message about what just happened, such as an undo
  // or an error, still shows, one at a time as always: the message about the
  // page steps aside for it and comes back once it is gone, also after going
  // to another screen. Swallowed instead, the undo of a wipe was lost, and
  // with it the note the wipe took (review of #77).
  lasting?: boolean;
}

const shownMs = 2_600;
const withActionMs = 6_000;

let timer: ReturnType<typeof setTimeout> | undefined;
// The message on show, and the message about the whole page until it is
// closed, on show or waiting for its turn.
let current: HTMLElement | null = null;
let lastingOne: ToastOptions | null = null;
// How each message closes, as its cross does.
const hides = new WeakMap<HTMLElement, () => void>();

export function showToast(options: ToastOptions): HTMLElement {
  const { text, kind = "info", action, close, lasting = false } = options;
  if (lasting) lastingOne = options;
  clearTimeout(timer);
  document.querySelector(".toast")?.remove();

  const stays = lasting || kind === "warning" || kind === "error";
  const hide = () => {
    clearTimeout(timer);
    toast.classList.remove("toast--shown");
    // A message that stays takes room at the end of the page: closed, it
    // gives that room back.
    if (stays) toast.remove();
    if (current !== toast) return;
    current = null;
    // The message about the page, closed or used, is gone for good; another
    // message that leaves gives it its place back.
    if (lasting) lastingOne = null;
    else if (lastingOne) showToast(lastingOne);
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
  current = toast;
  hides.set(toast, hide);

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

// Closes one message, as its cross does, if it is still the one on show: a
// message that a later event made untrue, such as "not kept" after a choice
// that was kept after all. Never one that took its place.
export function closeToast(toast: HTMLElement): void {
  if (current === toast) hides.get(toast)?.();
}

// Takes the message on show away, as when the visitor goes to another screen.
// A message about the whole page stays, or comes back.
export function clearToast(): void {
  clearTimeout(timer);
  document.querySelector(".toast")?.remove();
  current = null;
  if (lastingOne) showToast(lastingOne);
}

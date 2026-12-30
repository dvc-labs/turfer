// The one system for every message about what just happened, as in the
// prototype: "Rit bewaard", "Je bent afgemeld.", "Aanmelden is niet gelukt.".
// A flat block at the bottom of the screen, one at a time, with the colours
// of the page turned around. Good news goes away by itself; a warning or an
// error stays until it is closed, so nobody misses it by looking away. Every
// message has the same cross to close it. What is wrong with one field
// stands with that field, and a question is a dialog.
import { el, uniqueId } from "../dom.ts";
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
  // May wait for its turn, such as a message about the theme in the header,
  // which may answer late on any screen. It never pushes away an error or a
  // message with an action, such as "Opnieuw proberen" after an undo that
  // failed: that one is the only way back to what it is about. It waits
  // until that one is gone, by its cross, its action, its time or another
  // screen, and shows then if it still holds; closed before (closeToast), it
  // never shows. Once on show it is a message like any other. One at a time:
  // a later message that may wait takes the place of one that waits.
  waits?: { still: () => boolean };
  // Offers the same write again, such as "Opnieuw proberen" after an undo
  // that failed: the only way back to what it is about, such as the note of
  // a wiped ride. A newer message takes its place on show, as ever, and it
  // comes back once that one is gone, until it is closed, used, or another
  // screen comes. Two of them come back in turn, the newest first. Before
  // 3.9b the newer message took it for good.
  returns?: boolean;
  // A message about the same write that this one makes untrue, such as "not
  // sure" from a try before: this one takes its place, wherever it is, on
  // show, set aside or waiting for its turn, and it never comes back.
  replaces?: HTMLElement | null;
  // Takes the keyboard, as after a wipe with the keyboard (H1 of the UI
  // review of 3.9a): its action gets the focus at once and is described by
  // the text, so a screen reader says what it undoes. The message stays
  // while the focus is in it. When it goes with the focus in it, by its
  // cross, Escape, its action or another message in its place, back puts
  // the keyboard back where it came from, before the action runs.
  focus?: { back: () => void };
}

const shownMs = 2_600;
// Time to read an undo and to reach it (Beslissingen 2026-12-30).
const withActionMs = 8_000;

let timer: ReturnType<typeof setTimeout> | undefined;
// The message on show, and the message about the whole page until it is
// closed, on show or waiting for its turn.
let current: HTMLElement | null = null;
let lastingOne: ToastOptions | null = null;
// A message that may wait, made but waiting for its turn.
let waiting: { toast: HTMLElement; still: () => boolean } | null = null;
// The messages that come back (returns), set aside by a newer one: the
// newest last.
const aside: HTMLElement[] = [];
const returning = new WeakSet<HTMLElement>();
// How each message closes, as its cross does, and how it starts to count
// its time once on show.
const hides = new WeakMap<HTMLElement, () => void>();
const counts = new WeakMap<HTMLElement, () => void>();
// The messages that a message that may wait does not push away: an error,
// or one with an action, about what just happened. A message about the whole
// page steps aside for it, as for any other.
const holds = new WeakSet<HTMLElement>();
// How a message that took the keyboard gives it back.
const givesBack = new WeakMap<HTMLElement, () => void>();

// Gives the keyboard back, if it is still in the message that took it.
function giveBack(toast: HTMLElement): void {
  if (toast.contains(document.activeElement)) givesBack.get(toast)?.();
}

// Puts a message on show, in the place of the one before. One that comes
// back is set aside, if it is still in the page.
function put(toast: HTMLElement): void {
  clearTimeout(timer);
  if (current && current !== toast && current.isConnected && returning.has(current)) aside.push(current);
  const before = document.querySelector<HTMLElement>(".toast");
  if (before && before !== toast) giveBack(before);
  before?.remove();
  document.body.append(toast);
  toast.classList.add("toast--shown");
  current = toast;
  counts.get(toast)?.();
}

// Once the message on show is gone: one that comes back, the one that waited
// for its turn, if it still holds, or else the message about the page.
function next(): void {
  const back = aside.pop();
  if (back) return put(back);
  const turn = waiting;
  waiting = null;
  if (turn?.still()) put(turn.toast);
  else if (lastingOne) showToast(lastingOne);
}

// Forgets a message wherever it waits to show: set aside, or waiting for its
// turn.
function forget(toast: HTMLElement): void {
  const at = aside.indexOf(toast);
  if (at >= 0) aside.splice(at, 1);
  if (waiting?.toast === toast) waiting = null;
}

export function showToast(options: ToastOptions): HTMLElement {
  const { text, kind = "info", action, close, lasting = false, waits, returns = false, replaces = null, focus } = options;
  if (lasting) lastingOne = options;
  // The message it replaces goes for good: not set aside, and nothing else
  // gets its turn in between.
  if (replaces) {
    forget(replaces);
    if (current === replaces) {
      giveBack(replaces);
      replaces.remove();
      current = null;
    }
  }

  const stays = lasting || kind === "warning" || kind === "error";
  const hide = () => {
    clearTimeout(timer);
    giveBack(toast);
    toast.classList.remove("toast--shown");
    // A message that stays takes room at the end of the page: closed, it
    // gives that room back.
    if (stays) toast.remove();
    if (current !== toast) return;
    current = null;
    // The message about the page, closed or used, is gone for good; another
    // message that leaves gives it its place back.
    if (lasting) lastingOne = null;
    next();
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
  const words = el("span", { class: "toast__text", attrs: { id: uniqueId("toast") } }, text);
  // The action says what it is about: "Ongedaan maken", described by "Rit
  // gewist".
  undo?.setAttribute("aria-describedby", words.id);
  const toast = el(
    "div",
    {
      class: ["toast", kind === "info" ? null : `toast--${kind}`, stays ? "toast--stays" : null].filter(Boolean).join(" "),
      // An error is announced at once; the rest when the reader is ready.
      attrs: kind === "error" ? { role: "alert" } : { role: "status", "aria-live": "polite" },
      // Escape closes it, as its cross does.
      on: {
        keydown: (event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          hide();
        },
      },
    },
    // A colour accent per kind, with a sign of its own: a check for good
    // news, an exclamation mark for a warning or an error. For the eye only:
    // the text and the way it is announced say it too.
    kind === "info"
      ? null
      : el("span", { class: `toast__mark toast__mark--${kind === "success" ? "check" : "alert"}`, attrs: { "aria-hidden": "true" } }),
    // The action goes under the text when there is no room beside it.
    el("div", { class: "toast__body" }, words, undo),
    closeButton({ name: close, onClick: hide }),
  );
  hides.set(toast, hide);
  if (focus) givesBack.set(toast, focus.back);
  if ((kind === "error" || action) && !lasting) holds.add(toast);
  if (returns) returning.add(toast);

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
    counts.set(toast, wait);
  }
  // A later message that may wait takes the place of one that waited, also
  // when it shows at once: closed, it must not bring back the older one. A
  // message no longer in the page holds nothing.
  // So does one that comes back and is set aside.
  if (waits) waiting = null;
  if (waits && ((current?.isConnected && holds.has(current)) || aside.length > 0)) {
    waiting = { toast, still: waits.still };
    // Nothing on show, as when the message on show was the one it replaces:
    // one that was set aside comes back, and this one keeps waiting (review
    // of Codex on #93). Without it, neither showed until another message.
    if (!current?.isConnected) next();
  } else put(toast);
  if (focus && toast.isConnected) undo?.focus();
  return toast;
}

// Closes one message, as its cross does, if it is still the one on show: a
// message that a later event made untrue, such as "not kept" after a choice
// that was kept after all. Never one that took its place. One that waits for
// its turn, or to come back, no longer waits.
export function closeToast(toast: HTMLElement): void {
  if (current === toast) hides.get(toast)?.();
  else forget(toast);
}

// Takes the message on show away, as when the visitor goes to another screen.
// A message that waited for its turn gets it, if it still holds; a message
// about the whole page stays, or comes back.
// Whether a message is on show now, as a list asks before it counts another
// wipe in the message of the last one.
export const toastShown = (toast: HTMLElement | null): boolean => toast !== null && toast === current && toast.isConnected && toast.classList.contains("toast--shown");

// Messages that come back belong to the screen that said them: they go too.
export function clearToast(): void {
  clearTimeout(timer);
  document.querySelector(".toast")?.remove();
  current = null;
  aside.length = 0;
  next();
}

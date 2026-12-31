// One way to say what became of a write (api/client.md, part 11), so that
// every screen says the same about the same answer:
// - one kind of message per outcome (outcome.ts): good news for kept, a
//   warning for not sure or a newer build, an error for what was not
//   written;
// - the same write offered again only where it may go through (rule 9), in a
//   message that stays and comes back after a newer one;
// - nothing on a screen that is no longer on show, and so nothing over
//   sign-in (rule 5, part 6);
// - sign-in at once where nothing typed is lost, and offered in a message
//   where a form holds what was typed (rule 6);
// - a message about a write that a later try made untrue never comes back.
// The words are the screen's own: what the write was about only it knows.
import { type Outcome, mayGoThrough } from "../outcome.ts";
import { closeToast, showToast } from "./toast.ts";

interface Action {
  label: string;
  onClick: () => void;
}

export interface WriteMessage {
  outcome: Outcome;
  text: string;
  // The name of the cross: "Sluiten".
  close: string;
  // Whether the screen that says it is still the one on show (its still()).
  still: () => boolean;
  // The action of a write that went through, such as the undo of a wipe.
  action?: Action;
  // A write that went through whose news is no good news, such as a wipe:
  // a plain message, without the green check (Beslissingen 2026-12-27).
  plain?: boolean;
  // The same write once more ("Opnieuw proberen"), offered only where it may
  // go through: without an answer, or after a refusal that may pass.
  again?: Action;
  // For a session that is gone. A screen that holds what was typed, such as
  // a form, offers sign-in in a message and stays until it is clicked
  // (asked), so that what is typed can still be copied first; any other
  // screen shows sign-in at once.
  signIn?: Action & { asked: boolean };
  // A message that may come late on any screen, such as one about the theme,
  // waits for its turn behind an error or the offer of another write.
  waits?: boolean;
  // An earlier message about the same write, which this one makes untrue.
  replaces?: HTMLElement | null;
  // Takes the keyboard, as after a wipe with the keyboard: its action gets
  // the focus, and back puts it back once the message goes (toast.ts).
  focus?: { back: () => void };
  // The screen goes to another one first, as a form does once it kept what
  // it holds: the message is said there, on the screen it goes to, which
  // keeps it while it loads (styles.md, Van scherm tot scherm). Only while
  // the screen that says it is still on show.
  goes?: () => void;
}

const kinds = {
  kept: "success",
  unsure: "warning",
  updated: "warning",
  signedOut: "error",
  conflict: "error",
  refused: "error",
  refusedForNow: "error",
} as const satisfies Record<Outcome, "success" | "warning" | "error">;

// The kind of message an outcome gets, also where a form says it above its
// buttons: a warning for not sure and a newer build, an error for the rest.
export const kindOf = (outcome: Outcome): "success" | "warning" | "error" => kinds[outcome];

// What a screen says on its way to the next one (goes), while it takes that
// step. A page that runs an older build loads anew for that step (router.ts),
// and the message went with the old page: "Rit bewaard" never showed (found
// in a review of the whole code). The router keeps it in the tab before the
// page goes (keepWhatIsSaid), with the sign-in mark the tabs share
// (other-tabs.ts), and the new page takes it once (takeWhatWasKept) and says
// it (sayKept) only on a screen of the same session: never over sign-in, and
// not once another tab signed in since, as another account perhaps
// (CodeRabbit on the repair). Only a plain message: an action cannot outlive
// its page.
type Kind = "info" | "success" | "warning" | "error";
let onTheWay: { kind: Kind; text: string } | null = null;
const keptKey = "turfer.said";

export interface Kept {
  kind: Kind;
  text: string;
  mark: string | null;
}

export function keepWhatIsSaid(mark: string | null): void {
  if (onTheWay === null) return;
  try {
    window.sessionStorage.setItem(keptKey, JSON.stringify({ ...onTheWay, mark }));
  } catch {
    // Nothing is kept: the message goes with the page, as before.
  }
}

export function takeWhatWasKept(): Kept | null {
  let kept: unknown;
  try {
    const text = window.sessionStorage.getItem(keptKey);
    window.sessionStorage.removeItem(keptKey);
    kept = text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
  const { kind, text, mark } = (kept ?? {}) as { kind?: unknown; text?: unknown; mark?: unknown };
  if (typeof text !== "string" || (kind !== "info" && kind !== "success" && kind !== "warning" && kind !== "error")) return null;
  return { kind, text, mark: typeof mark === "string" ? mark : null };
}

export function sayKept(kept: Kept, close: string): void {
  showToast({ kind: kept.kind, text: kept.text, close });
}

// Says what became of a write, and gives the message, or null when nothing
// was shown.
export function sayWrite(message: WriteMessage): HTMLElement | null {
  const { outcome, text, close, still, action, again, signIn, plain = false, waits = false, replaces = null, focus, goes } = message;
  if (!still()) return null;
  if (goes) {
    const plainMessage = !(outcome === "kept" && action) && !(outcome === "signedOut" && signIn) && !(again && mayGoThrough(outcome));
    onTheWay = plainMessage ? { kind: plain && outcome === "kept" ? "info" : kinds[outcome], text } : null;
    try {
      goes();
    } finally {
      onTheWay = null;
    }
  }
  if (outcome === "signedOut" && signIn && !signIn.asked) {
    if (replaces) closeToast(replaces);
    signIn.onClick();
    return null;
  }
  const offered = outcome === "kept" ? action : outcome === "signedOut" ? signIn : again && mayGoThrough(outcome) ? again : undefined;
  return showToast({
    kind: plain && outcome === "kept" ? "info" : kinds[outcome],
    text,
    close,
    ...(offered ? { action: { label: offered.label, onClick: offered.onClick } } : {}),
    returns: offered !== undefined && offered === again,
    ...(waits ? { waits: { still } } : {}),
    replaces,
    ...(focus && offered ? { focus } : {}),
  });
}

// The messages about one write over its tries: each takes the place of the
// one before, which never comes back, and a later try that went through
// without a word of its own closes what was said.
export function writeMessages(): { say: (message: Omit<WriteMessage, "replaces">) => HTMLElement | null; done: () => void } {
  let said: HTMLElement | null = null;
  return {
    say(message) {
      said = sayWrite({ ...message, replaces: said });
      return said;
    },
    done() {
      if (said) closeToast(said);
      said = null;
    },
  };
}

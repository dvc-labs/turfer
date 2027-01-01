// A form: its fields, one place for what went wrong and its buttons, with
// the main action first. The page checks and sends it, never the browser.
import { el, uniqueId } from "../dom.ts";
import type { Outcome } from "../outcome.ts";
import { buttonRow } from "./button.ts";
import { kindOf } from "./write-message.ts";

export interface FormOptions {
  // One goal per form, and its name says which.
  name: string;
  children: (Node | null | false)[];
  // A way out that goes to another screen is a link.
  actions: (HTMLButtonElement | HTMLAnchorElement)[];
  onSubmit: () => void;
}

export interface Form {
  root: HTMLFormElement;
  // What keeps the form from being kept, above its buttons. What became of a
  // write has the kind of message of its outcome, as everywhere (L8 of the
  // UI review of 3.9a): not sure or a newer Turfer is a warning in orange,
  // said politely; what was not written, or a form to check, an error in
  // red, said at once.
  setError: (message: string | null, outcome?: Outcome) => void;
  // What keeps the form from being sent, with the keyboard on the first
  // field that says it is wrong, in the order of the page: one who checks
  // the fields starts where the first fault is. also: the other forms of a
  // screen of more than one, such as the two cards of the route maker.
  showWrong: (message: string, ...also: HTMLElement[]) => void;
  // DIFFERENT ON PURPOSE, do not align: only the form to register locks
  // while it is sent; the ride form and the route maker leave their fields
  // open and judge an answer by what stood there at the click. The lock
  // answers a review of turfer#117 and a choice of Beslissingen 2027-01-01
  // (turfer-ops styles.md, Formulier).
  //
  // While what the form holds is on its way, nothing in it changes, so that
  // what the server says is about what stands there (CodeRabbit on
  // turfer#117: a late refusal of a password landed on another one typed
  // meanwhile). A field keeps what was typed, and the keyboard if it is
  // there; a choice and a box stay as they were. Faded, as a button that
  // waits. Its buttons are not its own to lock: they wait one at a time
  // (oneAtATime in button.ts), and Toon still shows what was typed.
  setSending: (sending: boolean) => void;
}

export function form({ name, children, actions, onSubmit }: FormOptions): Form {
  const error = el("p", { class: "form__error", attrs: { role: "alert" } });
  const root = el(
    "form",
    {
      class: "form",
      // An id, so that a submit button outside the form can send it, as the
      // main action of the page sends the ride form.
      attrs: { id: uniqueId("form"), "aria-label": name, novalidate: "" },
      on: {
        submit: (event) => {
          event.preventDefault();
          onSubmit();
        },
      },
    },
    el("div", { class: "form__fields" }, ...children),
    error,
    // A form whose main action is the one of the page has no row of its
    // own: what keeps it from being sent is then right above that action.
    actions.length > 0 ? buttonRow(...actions) : null,
  );
  const setError = (message: string | null, outcome?: Outcome) => {
    const warns = outcome !== undefined && kindOf(outcome) === "warning";
    error.className = warns ? "form__error form__error--warning" : "form__error";
    error.setAttribute("role", warns ? "status" : "alert");
    error.textContent = message ?? "";
  };
  return {
    root,
    setError,
    setSending(sending) {
      for (const input of root.querySelectorAll<HTMLInputElement>("input")) {
        if (input.type === "radio" || input.type === "checkbox") input.disabled = sending;
        else input.readOnly = sending;
      }
    },
    showWrong(message, ...also) {
      setError(message);
      const wrong = [root, ...also].flatMap((part) => [...part.querySelectorAll<HTMLElement>('[aria-invalid="true"]')]);
      wrong.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      wrong[0]?.focus();
    },
  };
}

// On a wide screen the fields stand two by two; this takes the whole width.
export function formWide(...children: (Node | null | false)[]): HTMLDivElement {
  return el("div", { class: "form__wide" }, ...children);
}

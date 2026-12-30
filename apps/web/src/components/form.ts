// A form: its fields, one place for what went wrong and its buttons, with
// the main action first. The page checks and sends it, never the browser.
import { el } from "../dom.ts";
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
}

export function form({ name, children, actions, onSubmit }: FormOptions): Form {
  const error = el("p", { class: "form__error", attrs: { role: "alert" } });
  const root = el(
    "form",
    {
      class: "form",
      attrs: { "aria-label": name, novalidate: "" },
      on: {
        submit: (event) => {
          event.preventDefault();
          onSubmit();
        },
      },
    },
    el("div", { class: "form__fields" }, ...children),
    error,
    buttonRow(...actions),
  );
  return {
    root,
    setError(message, outcome) {
      const warns = outcome !== undefined && kindOf(outcome) === "warning";
      error.className = warns ? "form__error form__error--warning" : "form__error";
      error.setAttribute("role", warns ? "status" : "alert");
      error.textContent = message ?? "";
    },
  };
}

// On a wide screen the fields stand two by two; this takes the whole width.
export function formWide(...children: (Node | null | false)[]): HTMLDivElement {
  return el("div", { class: "form__wide" }, ...children);
}

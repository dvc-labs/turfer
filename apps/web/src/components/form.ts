// A form: its fields, one place for what went wrong and its buttons, with
// the main action first. The page checks and sends it, never the browser.
import { el } from "../dom.ts";
import { buttonRow } from "./button.ts";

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
  setError: (message: string | null) => void;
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
    setError(message) {
      error.textContent = message ?? "";
    },
  };
}

// On a wide screen the fields stand two by two; this takes the whole width.
export function formWide(...children: (Node | null | false)[]): HTMLDivElement {
  return el("div", { class: "form__wide" }, ...children);
}

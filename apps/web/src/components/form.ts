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
  // What keeps the form from being sent, with the keyboard on the first
  // field that says it is wrong, in the order of the page: one who checks
  // the fields starts where the first fault is. also: the other forms of a
  // screen of more than one, such as the two cards of the route maker.
  showWrong: (message: string, ...also: HTMLElement[]) => void;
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
  const setError = (message: string | null) => {
    error.textContent = message ?? "";
  };
  return {
    root,
    setError,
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

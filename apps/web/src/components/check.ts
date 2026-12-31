// A box to tick, for a yes that someone gives on purpose, such as agreeing
// to the terms. A real checkbox, drawn in Turfer's own style: no box of the
// browser, and the keyboard and screen readers know it as a checkbox. For
// something that is on or off, such as a setting, take the switch (toggle).
// Like a field it can say what is wrong, under its label.
import { el, uniqueId } from "../dom.ts";

export interface CheckOptions {
  label: string;
  name: string;
  checked?: boolean;
  hint?: string;
  onChange?: (checked: boolean) => void;
}

export interface Check {
  root: HTMLElement;
  input: HTMLInputElement;
  setError: (message: string | null) => void;
}

export function check({ label, name, checked = false, hint, onChange }: CheckOptions): Check {
  const id = uniqueId(name);
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const input = el("input", {
    class: "check__input",
    attrs: { type: "checkbox", id, name, ...(hint ? { "aria-describedby": hintId } : {}) },
    on: { change: () => onChange?.(input.checked) },
  });
  input.checked = checked;
  const error = el("p", { class: "check__error", attrs: { id: errorId, "aria-live": "polite" } });
  return {
    root: el(
      "div",
      { class: "check" },
      input,
      el("label", { attrs: { for: id } }, label),
      hint ? el("p", { class: "hint", attrs: { id: hintId } }, hint) : null,
      error,
    ),
    input,
    setError(message) {
      error.textContent = message ?? "";
      const described = [hint ? hintId : null, message ? errorId : null].filter(Boolean).join(" ");
      if (described) input.setAttribute("aria-describedby", described);
      else input.removeAttribute("aria-describedby");
      if (message) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    },
  };
}

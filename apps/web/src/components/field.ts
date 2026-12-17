// A form field with its label and room for an error. The error is linked to
// the input, so a screen reader reads it with the field.
import { el, uniqueId } from "../dom.ts";

export interface FieldOptions {
  label: string;
  name: string;
  type?: string;
  required?: boolean;
}

export interface Field {
  root: HTMLElement;
  input: HTMLInputElement;
  setError: (message: string | null) => void;
}

export function field({ label, name, type = "text", required = false }: FieldOptions): Field {
  const id = uniqueId(name);
  const errorId = `${id}-error`;
  const input = el("input", { attrs: { id, name, type, ...(required ? { required: "" } : {}) } });
  const error = el("p", { class: "field__error", attrs: { id: errorId, "aria-live": "polite" } });

  return {
    root: el("div", { class: "field" }, el("label", { attrs: { for: id } }, label), input, error),
    input,
    setError(message) {
      error.textContent = message ?? "";
      if (message) {
        input.setAttribute("aria-invalid", "true");
        input.setAttribute("aria-describedby", errorId);
      } else {
        input.removeAttribute("aria-invalid");
        input.removeAttribute("aria-describedby");
      }
    },
  };
}

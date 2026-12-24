// A form field with its label, a hint and room for an error. Hint and error
// are linked to the input, so a screen reader reads them with the field.
// Numbers and times are text fields that ask a phone for digits: the browser
// draws no arrows and no clock.
import { el, uniqueId } from "../dom.ts";

export interface FieldOptions {
  label: string;
  name: string;
  type?: "text" | "number" | "decimal" | "time";
  required?: boolean;
  // Said in the label when the field may stay empty: "optioneel".
  optional?: string;
  hint?: string;
  placeholder?: string;
  value?: string;
  maxLength?: number;
  autocomplete?: string;
  // Small buttons beside the input, such as "now".
  actions?: HTMLButtonElement[];
}

export interface Field {
  root: HTMLElement;
  input: HTMLInputElement;
  // The input with what stands beside it.
  control: HTMLElement;
  setError: (message: string | null) => void;
  // Fills the field from the screen, such as a time worked out. It is not
  // told back as typed: the screen knows what it filled in.
  setValue: (value: string) => void;
}

// A time as someone types it: 7:42, 742, 7u42, 07.42. Null when it is none.
export function parseClockTime(typed: string): string | null {
  const match = /^(\d{1,2})\s*[:.uh ]\s*(\d{2})$/i.exec(typed.trim()) ?? /^(\d{1,2})(\d{2})$/.exec(typed.trim());
  if (!match) return null;
  const [hours, minutes] = [Number(match[1]), Number(match[2])];
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

const keyboards = { text: null, number: "numeric", decimal: "decimal", time: "numeric" } as const;

export function field({
  label,
  name,
  type = "text",
  required = false,
  optional,
  hint,
  placeholder,
  value,
  maxLength,
  autocomplete,
  actions = [],
}: FieldOptions): Field {
  const id = uniqueId(name);
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const keyboard = keyboards[type];
  const input = el("input", {
    attrs: {
      id,
      name,
      type: "text",
      ...(keyboard ? { inputmode: keyboard } : {}),
      ...(required ? { required: "" } : {}),
      ...(placeholder ? { placeholder } : {}),
      ...(maxLength ? { maxlength: String(maxLength) } : {}),
      ...(autocomplete ? { autocomplete } : {}),
      ...(hint ? { "aria-describedby": hintId } : {}),
    },
  });
  if (value !== undefined) input.value = value;
  if (type === "time") {
    input.addEventListener("change", () => {
      input.value = parseClockTime(input.value) ?? input.value;
    });
  }
  const error = el("p", { class: "field__error", attrs: { id: errorId, "aria-live": "polite" } });
  const control = el("div", { class: "field__control" }, input, ...actions);

  return {
    root: el(
      "div",
      { class: "field" },
      el("label", { attrs: { for: id } }, optional ? `${label} (${optional})` : label),
      control,
      hint ? el("p", { class: "hint", attrs: { id: hintId } }, hint) : null,
      error,
    ),
    input,
    control,
    setValue(next) {
      input.value = next;
    },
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

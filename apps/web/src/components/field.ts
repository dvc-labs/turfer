// A form field with its label, a hint and room for an error. Hint and error
// are linked to the input, so a screen reader reads them with the field.
// Numbers and times are text fields that ask a phone for digits: the browser
// draws no arrows and no clock. An e-mail address and a password are fields
// of their own kind, so that a phone shows the right keyboard and a password
// manager knows what to fill in; a password can be shown with the button
// beside it (NIST SP 800-63B-4: rather than asking it twice).
import { el, uniqueId } from "../dom.ts";
import { button } from "./button.ts";

export interface FieldOptions {
  label: string;
  name: string;
  type?: "text" | "number" | "decimal" | "time" | "email" | "password";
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
  // For a password: the words of the button that shows it, and hides it
  // again.
  reveal?: { show: string; hide: string };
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

// While a time is typed: the colon comes as soon as the digits make a time,
// as a keypad of digits has none. Four digits make uu:mm (0224 is 02:24).
// Three make u:mm only from 3 on (742 is 7:42): 022 or 123 may still become
// 02:24 or 12:30, so they wait. What makes no time stays as it is typed, and
// leaving the field tidies it (parseClockTime).
export function typingClockTime(typed: string): string {
  if (!/^[\d:]+$/.test(typed)) return typed;
  const digits = typed.replaceAll(":", "");
  const shown =
    digits.length === 4
      ? `${digits.slice(0, 2)}:${digits.slice(2)}`
      : digits.length === 3 && Number(digits[0]) >= 3
        ? `${digits.slice(0, 1)}:${digits.slice(1)}`
        : null;
  return shown !== null && parseClockTime(shown) !== null ? shown : typed;
}

const keyboards = { text: null, number: "numeric", decimal: "decimal", time: "numeric", email: "email", password: null } as const;
// What the input itself is: an address and a password are real fields of
// their kind; a number or a time is text with a keyboard of digits.
const inputTypes = { text: "text", number: "text", decimal: "text", time: "text", email: "email", password: "password" } as const;

// DIFFERENT ON PURPOSE, do not align with the other fields: a password field
// is emptied and hidden again whenever the page is left, while every other
// field keeps what was typed. It is a real password input, with a Toon
// button beside it when reveal is given, whose words swap, without
// aria-pressed; numbers and times are text inputs with a keypad. Each
// difference answers a review of turfer#117 and a choice of Beslissingen
// 2027-01-01 (turfer-ops styles.md, Veld); tests/web/controls.test.ts pins
// the emptying and the hiding.
//
// Each password on the page, with what empties and hides it. A page that is
// left, as for Google, the browser may keep and bring back with Back as it
// was: a password typed there, or shown, would stand there for whoever
// presses Back. So it goes, hidden again, whenever the page is left; the
// other fields stay (the first external review of turfer#117; Beslissingen
// 2027-01-01). The listener is made once, outside field: one made inside it
// would hold the first password field as long as the page lives.
const forgets = new WeakMap<HTMLInputElement, () => void>();
let hearingLeave = false;

function forgetPasswords() {
  for (const each of document.querySelectorAll("input")) forgets.get(each)?.();
}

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
  reveal,
}: FieldOptions): Field {
  const id = uniqueId(name);
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const keyboard = keyboards[type];
  const input = el("input", {
    attrs: {
      id,
      name,
      type: inputTypes[type],
      ...(keyboard ? { inputmode: keyboard } : {}),
      // What is typed stays as it is: no capital put first, no word put right.
      ...(type === "email" || type === "password" ? { autocapitalize: "none", spellcheck: "false" } : {}),
      ...(required ? { required: "" } : {}),
      ...(placeholder ? { placeholder } : {}),
      ...(maxLength ? { maxlength: String(maxLength) } : {}),
      ...(autocomplete ? { autocomplete } : {}),
      ...(hint ? { "aria-describedby": hintId } : {}),
    },
  });
  if (value !== undefined) input.value = value;
  if (type === "time") {
    // Only at the end, and never on a deletion: a colon put in would move
    // what is being typed, or come back as it is taken away.
    input.addEventListener("input", (event) => {
      const deleting = event instanceof InputEvent && event.inputType.startsWith("delete");
      if (deleting || input.selectionStart !== input.value.length) return;
      const shown = typingClockTime(input.value);
      if (shown !== input.value) input.value = shown;
    });
    // Safari fires no change on leaving a field whose value a script set
    // last, as the colon above: then the field tells it itself, once.
    let atFocus = input.value;
    let told = false;
    input.addEventListener("focus", () => {
      atFocus = input.value;
      told = false;
    });
    input.addEventListener("change", () => {
      told = true;
      input.value = parseClockTime(input.value) ?? input.value;
    });
    input.addEventListener("blur", () => {
      if (!told && input.value !== atFocus) input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  // Shows the password, and hides it again. The value and where the caret
  // stands stay as they are. Its words say what it does next; a button whose
  // words change is no toggle as well (aria-pressed), or a screen reader
  // hears "Verberg, pressed" (WAI-ARIA, the button pattern).
  const shower =
    type === "password" && reveal
      ? button({
          label: reveal.show,
          kind: "secondary",
          size: "compact",
          onClick: () => {
            const shown = input.type === "password";
            input.type = shown ? "text" : "password";
            shower?.replaceChildren(shown ? reveal.hide : reveal.show);
          },
        })
      : null;
  shower?.setAttribute("aria-controls", id);
  if (type === "password") {
    forgets.set(input, () => {
      input.value = "";
      input.type = "password";
      if (reveal) shower?.replaceChildren(reveal.show);
    });
    if (!hearingLeave) {
      hearingLeave = true;
      window.addEventListener("pagehide", forgetPasswords);
    }
  }
  const error = el("p", { class: "field__error", attrs: { id: errorId, "aria-live": "polite" } });
  const control = el("div", { class: "field__control" }, input, ...actions, ...(shower ? [shower] : []));

  return {
    // Two parts: the label, and under it the control with its hint and
    // error. Side by side in a form, the labels of a row of fields take one
    // row and the controls the next, so the controls line up however long a
    // label is (M2 of the UI review of 3.9a).
    root: el(
      "div",
      { class: "field" },
      el("label", { attrs: { for: id } }, optional ? `${label} (${optional})` : label),
      el("div", { class: "field__body" }, control, hint ? el("p", { class: "hint", attrs: { id: hintId } }, hint) : null, error),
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

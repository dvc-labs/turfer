// A switch for something that is on or off, such as a detour. A real
// checkbox that says it is a switch, drawn in Turfer's own style.
import { el, uniqueId } from "../dom.ts";

export interface ToggleOptions {
  label: string;
  name: string;
  checked?: boolean;
  hint?: string;
  onChange?: (checked: boolean) => void;
}

export interface Toggle {
  root: HTMLElement;
  input: HTMLInputElement;
}

export function toggle({ label, name, checked = false, hint, onChange }: ToggleOptions): Toggle {
  const id = uniqueId(name);
  const hintId = `${id}-hint`;
  const input = el("input", {
    class: "toggle__input",
    attrs: { type: "checkbox", role: "switch", id, name, ...(hint ? { "aria-describedby": hintId } : {}) },
    on: { change: () => onChange?.(input.checked) },
  });
  input.checked = checked;
  return {
    root: el(
      "div",
      { class: "toggle" },
      input,
      el("label", { attrs: { for: id } }, label),
      hint ? el("p", { class: "hint", attrs: { id: hintId } }, hint) : null,
    ),
    input,
  };
}

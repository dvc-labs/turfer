// A small set of choices shown side by side, such as the theme: one of them
// is always on. Real radio buttons under Turfer's own style, so the keyboard
// and screen readers work as everywhere, and no browser draws its own list.
import { el, uniqueId } from "../dom.ts";

export interface ChoiceGroupOptions<V extends string> {
  legend: string;
  name: string;
  options: readonly { value: V; label: string }[];
  value: V;
  onChange: (value: V) => void;
}

export function choiceGroup<V extends string>({ legend, name, options, value, onChange }: ChoiceGroupOptions<V>): HTMLFieldSetElement {
  return el(
    "fieldset",
    { class: "choice-group" },
    el("legend", { class: "visually-hidden" }, legend),
    ...options.map((option) => {
      const id = uniqueId(name);
      const radio = el("input", {
        class: "visually-hidden",
        attrs: { type: "radio", id, name, value: option.value, ...(option.value === value ? { checked: "" } : {}) },
        on: { change: () => onChange(option.value) },
      });
      return el("span", { class: "choice-group__option" }, radio, el("label", { attrs: { for: id } }, option.label));
    }),
  );
}

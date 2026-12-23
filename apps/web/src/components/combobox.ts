// A field to type in that also offers a list, such as a stop: what was typed
// narrows the list, and a name that is not in it may stay. A real text field
// that says it has a list; Turfer draws the list, the browser none.
//
// An option may carry a value, such as the id of a stop, and a second line
// under its name. Two stops may carry one name: the second line tells them
// apart in the list, and the field says which one was picked by its value,
// never by its name.
import { nameKey } from "@turfer/core";
import { el, uniqueId } from "../dom.ts";
import { field, type Field, type FieldOptions } from "./field.ts";
import { popup } from "./popup.ts";

export interface ComboboxOption {
  label: string;
  value?: string;
  // A small second line under the name, such as the municipality of a stop.
  detail?: string;
}

export interface ComboboxOptions extends Omit<FieldOptions, "type" | "actions" | "autocomplete"> {
  options: readonly (string | ComboboxOption)[];
  // A small line above the list, such as "Je haltes".
  heading?: string;
  labels: { toggle: string };
  // The value of the option the field starts with, such as the stop of a
  // ride that is changed.
  picked?: string;
  // Every change of the text: typed, or picked from the list.
  onChange?: (value: string) => void;
}

export interface Combobox extends Field {
  setOptions: (options: readonly (string | ComboboxOption)[]) => void;
  // The value of the option that was picked from the list, for as long as the
  // text is its name. Null once something else is typed.
  picked: () => string | null;
}

const optionOf = (option: string | ComboboxOption): ComboboxOption => (typeof option === "string" ? { label: option } : option);

export function combobox({ options, heading, labels, picked: pickedFirst, onChange, ...fieldOptions }: ComboboxOptions): Combobox {
  const base = field({ ...fieldOptions, autocomplete: "off" });
  const { input, control } = base;
  const listId = uniqueId(`${fieldOptions.name}-list`);
  let all = options.map(optionOf);
  let offered: ComboboxOption[] = [];
  let active = -1;
  // The option that was picked, with the name it had then.
  let chosen: ComboboxOption | null = all.find((option) => option.value !== undefined && option.value === pickedFirst && option.label === input.value) ?? null;

  const list = el("ul", { class: "combobox__list", attrs: { id: listId, role: "listbox", "aria-label": fieldOptions.label } });
  const sheet = el("div", {}, heading ? el("p", { class: "popup__heading", attrs: { "aria-hidden": "true" } }, heading) : null, list);
  const toggle = el("button", {
    class: "field__toggle",
    attrs: { type: "button", tabindex: "-1", "aria-label": labels.toggle },
    on: {
      click: () => {
        if (panel.isOpen()) close();
        else offer(all);
        input.focus();
      },
    },
  });
  for (const [name, value] of Object.entries({ role: "combobox", "aria-autocomplete": "list", "aria-controls": listId })) {
    input.setAttribute(name, value);
  }
  control.classList.add("field__control--toggle");
  control.append(toggle, sheet);
  const panel = popup({ root: control, panel: sheet, opener: input, onClose: () => mark(-1) });

  const shown = () => [...list.querySelectorAll<HTMLElement>("[role=option]")];
  // As stops are compared: without capitals, accents and punctuation. The
  // second line counts too, so a municipality finds its stops.
  const fitting = () => {
    const typed = nameKey(input.value);
    return typed ? all.filter((option) => nameKey(`${option.label} ${option.detail ?? ""}`).includes(typed)) : all;
  };

  function mark(index: number) {
    active = index;
    for (const [position, option] of shown().entries()) {
      option.setAttribute("aria-selected", position === index ? "true" : "false");
      if (position === index) {
        input.setAttribute("aria-activedescendant", option.id);
        option.scrollIntoView?.({ block: "nearest" });
      }
    }
    if (index < 0) input.removeAttribute("aria-activedescendant");
  }

  const close = () => panel.close();

  function offer(items: readonly ComboboxOption[]) {
    offered = [...items];
    if (items.length === 0) {
      close();
      return;
    }
    list.replaceChildren(
      ...items.map((item) =>
        el(
          "li",
          { attrs: { id: uniqueId(listId), role: "option", "aria-selected": "false" }, on: { click: () => pick(item) } },
          el("span", { class: "combobox__label" }, item.label),
          // A pause before the second line, for a screen reader only.
          ...(item.detail ? [el("span", { class: "visually-hidden" }, ", "), el("span", { class: "combobox__detail" }, item.detail)] : []),
        ),
      ),
    );
    mark(-1);
    panel.open();
  }

  function pick(option: ComboboxOption) {
    input.value = option.label;
    chosen = option;
    close();
    onChange?.(option.label);
  }

  input.addEventListener("input", () => {
    chosen = null;
    onChange?.(input.value);
    offer(input.value.trim() ? fitting() : []);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!panel.isOpen()) {
        const fits = fitting();
        offer(fits.length > 0 ? fits : all);
        return;
      }
      const count = offered.length;
      const step = event.key === "ArrowDown" ? 1 : -1;
      mark((active + step + count + (active < 0 && step < 0 ? 1 : 0)) % count);
    } else if (event.key === "Enter" && panel.isOpen() && active >= 0) {
      // Takes the option; the form around it is not sent by the same key.
      event.preventDefault();
      const option = offered[active];
      if (option) pick(option);
    } else if (event.key === "Escape" && panel.isOpen()) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });

  return {
    ...base,
    setOptions(next) {
      all = next.map(optionOf);
      if (panel.isOpen()) offer(fitting());
    },
    picked: () => (chosen?.value !== undefined && chosen.label === input.value ? chosen.value : null),
  };
}

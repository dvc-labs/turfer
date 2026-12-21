// A field to type in that also offers a list, such as a stop: what was typed
// narrows the list, and a name that is not in it may stay. A real text field
// that says it has a list; Turfer draws the list, the browser none.
import { nameKey } from "@turfer/core";
import { el, uniqueId } from "../dom.ts";
import { field, type Field, type FieldOptions } from "./field.ts";
import { popup } from "./popup.ts";

export interface ComboboxOptions extends Omit<FieldOptions, "type" | "actions" | "autocomplete"> {
  options: readonly string[];
  // A small line above the list, such as "Je haltes".
  heading?: string;
  labels: { toggle: string };
  // Every change of the text: typed, or picked from the list.
  onChange?: (value: string) => void;
}

export interface Combobox extends Field {
  setOptions: (options: readonly string[]) => void;
}

export function combobox({ options, heading, labels, onChange, ...fieldOptions }: ComboboxOptions): Combobox {
  const base = field({ ...fieldOptions, autocomplete: "off" });
  const { input, control } = base;
  const listId = uniqueId(`${fieldOptions.name}-list`);
  let all = [...options];
  let active = -1;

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
  // As stops are compared: without capitals, accents and punctuation.
  const fitting = () => {
    const typed = nameKey(input.value);
    return typed ? all.filter((option) => nameKey(option).includes(typed)) : all;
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

  function offer(items: readonly string[]) {
    if (items.length === 0) {
      close();
      return;
    }
    list.replaceChildren(
      ...items.map((item) =>
        el("li", { attrs: { id: uniqueId(listId), role: "option", "aria-selected": "false" }, on: { click: () => pick(item) } }, item),
      ),
    );
    mark(-1);
    panel.open();
  }

  function pick(value: string) {
    input.value = value;
    close();
    onChange?.(value);
  }

  input.addEventListener("input", () => {
    onChange?.(input.value);
    offer(input.value.trim() ? fitting() : []);
  });
  input.addEventListener("keydown", (event) => {
    const options = shown();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!panel.isOpen()) {
        const fits = fitting();
        offer(fits.length > 0 ? fits : all);
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      mark((active + step + options.length + (active < 0 && step < 0 ? 1 : 0)) % options.length);
    } else if (event.key === "Enter" && panel.isOpen() && active >= 0) {
      // Takes the option; the form around it is not sent by the same key.
      event.preventDefault();
      pick(options[active]?.textContent ?? input.value);
    } else if (event.key === "Escape" && panel.isOpen()) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });

  return {
    ...base,
    setOptions(next) {
      all = [...next];
      if (panel.isOpen()) offer(fitting());
    },
  };
}

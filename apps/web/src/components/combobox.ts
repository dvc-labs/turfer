// A field to type in that also offers a list, such as a stop: what was typed
// narrows the list, and a name that is not in it may stay. A real text field
// that says it has a list; Turfer draws the list, the browser none.
//
// An option may carry a value, such as the id of a stop, and a second line
// under its name. Two stops may carry one name: the second line tells them
// apart in the list, and the field says which one was picked by its value,
// never by its name.
//
// A screen may offer a shorter list first, such as the stops of the line of
// a ride, in groups with a heading each ("Richting Gent Zuid"). What is typed
// is looked for in it first, and then among the other options under a
// heading of their own, so that every option can still be found and picked.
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

// Options under a heading, a group of the list for a screen reader too.
export interface ComboboxGroup {
  heading: string;
  options: readonly (string | ComboboxOption)[];
}

export interface Shortlist {
  groups: readonly ComboboxGroup[];
  // The heading of the other options, found by typing: "Andere haltes".
  others: string;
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
  // The list to offer first, or null to offer every option again.
  setShortlist: (shortlist: Shortlist | null) => void;
  // The value of the option that was picked from the list, for as long as the
  // text is its name. Null once something else is typed.
  picked: () => string | null;
}

const optionOf = (option: string | ComboboxOption): ComboboxOption => (typeof option === "string" ? { label: option } : option);
// What tells an option from another: its value, else its name.
const keyOf = (option: ComboboxOption) => option.value ?? option.label;

// Options as the list shows them: under a heading, or under none.
interface Part {
  heading: string | null;
  options: ComboboxOption[];
}

export function combobox({ options, heading, labels, picked: pickedFirst, onChange, ...fieldOptions }: ComboboxOptions): Combobox {
  const base = field({ ...fieldOptions, autocomplete: "off" });
  const { input, control } = base;
  const listId = uniqueId(`${fieldOptions.name}-list`);
  let all = options.map(optionOf);
  let short: { groups: Part[]; others: string } | null = null;
  let offered: ComboboxOption[] = [];
  let active = -1;
  // The option that was picked, with the name it had then.
  let chosen: ComboboxOption | null = all.find((option) => option.value !== undefined && option.value === pickedFirst && option.label === input.value) ?? null;

  const list = el("ul", { class: "combobox__list", attrs: { id: listId, role: "listbox", "aria-label": fieldOptions.label } });
  // The heading of the field: over every option, not over the groups of a
  // shorter list, which have their own.
  const fieldHeading = heading ? el("p", { class: "popup__heading", attrs: { "aria-hidden": "true" } }, heading) : null;
  const sheet = el("div", {}, fieldHeading, list);
  const toggle = el("button", {
    class: "field__toggle",
    attrs: { type: "button", tabindex: "-1", "aria-label": labels.toggle },
    on: {
      click: () => {
        if (panel.isOpen()) close();
        else offer(fitting(""));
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
  // second line counts too, so a municipality finds its stops. Nothing typed
  // offers the shorter list, or else every option, also when the shorter
  // list has none; what is typed is looked for in the shorter list, and then
  // among the options that are not in it.
  const optionsIn = (parts: readonly Part[]) => parts.reduce((total, part) => total + part.options.length, 0);
  const fitting = (text = input.value): Part[] => {
    const typed = nameKey(text);
    const fit = (options: readonly ComboboxOption[]) =>
      typed ? options.filter((option) => nameKey(`${option.label} ${option.detail ?? ""}`).includes(typed)) : [...options];
    if (!short || (!typed && optionsIn(short.groups) === 0)) return [{ heading: null, options: fit(all) }];
    const listed = new Set(short.groups.flatMap((group) => group.options.map(keyOf)));
    const groups = short.groups.map((group) => ({ heading: group.heading, options: fit(group.options) }));
    return typed ? [...groups, { heading: short.others, options: fit(all.filter((option) => !listed.has(keyOf(option)))) }] : groups;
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

  const optionItem = (item: ComboboxOption) =>
    el(
      "li",
      { attrs: { id: uniqueId(listId), role: "option", "aria-selected": "false" }, on: { click: () => pick(item) } },
      el("span", { class: "combobox__label" }, item.label),
      // A pause before the second line, for a screen reader only.
      ...(item.detail ? [el("span", { class: "visually-hidden" }, ", "), el("span", { class: "combobox__detail" }, item.detail)] : []),
    );
  // A group of the list, named by its heading, as a screen reader hears it.
  // The item around it only keeps the list a list.
  const groupItem = (heading: string, items: readonly ComboboxOption[]) => {
    const headingId = uniqueId(`${listId}-group`);
    return el(
      "li",
      { attrs: { role: "none" } },
      el(
        "ul",
        { class: "combobox__group", attrs: { role: "group", "aria-labelledby": headingId } },
        el("li", { class: "popup__heading", attrs: { id: headingId, role: "presentation" } }, heading),
        ...items.map(optionItem),
      ),
    );
  };

  function offer(parts: readonly Part[]) {
    const filled = parts.filter((part) => part.options.length > 0);
    offered = filled.flatMap((part) => part.options);
    if (offered.length === 0) {
      close();
      return;
    }
    list.replaceChildren(...filled.flatMap((part) => (part.heading === null ? part.options.map(optionItem) : [groupItem(part.heading, part.options)])));
    if (fieldHeading) fieldHeading.hidden = filled.some((part) => part.heading !== null);
    mark(-1);
    panel.open();
  }

  function pick(option: ComboboxOption) {
    input.value = option.label;
    chosen = option;
    close();
    onChange?.(option.label);
  }

  // While the screen hears of a key, a new list it hands over waits: the
  // list is drawn once, right after.
  let typing = false;
  input.addEventListener("input", () => {
    chosen = null;
    typing = true;
    try {
      onChange?.(input.value);
    } finally {
      typing = false;
    }
    offer(input.value.trim() ? fitting() : []);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!panel.isOpen()) {
        const fits = fitting();
        offer(optionsIn(fits) > 0 ? fits : fitting(""));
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
      if (panel.isOpen() && !typing) offer(fitting());
    },
    setShortlist(next) {
      short = next && { groups: next.groups.map((group) => ({ heading: group.heading, options: group.options.map(optionOf) })), others: next.others };
      if (panel.isOpen() && !typing) offer(fitting());
    },
    picked: () => (chosen?.value !== undefined && chosen.label === input.value ? chosen.value : null),
  };
}

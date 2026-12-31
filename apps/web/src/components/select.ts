// A list to pick one thing from, such as the place of a stop in a route. A
// button shows the choice and opens the list under it, in Turfer's own style.
// The list holds real radio buttons, so the arrow keys and screen readers
// work as everywhere; the browser draws no list of its own.
import { el, uniqueId } from "../dom.ts";
import { popup } from "./popup.ts";

export interface SelectOptions<V extends string> {
  label: string;
  name: string;
  options: readonly { value: V; label: string }[];
  value: V;
  hint?: string;
  // Each change of the choice, also each arrow key while the list is open.
  onChange?: (value: V) => void;
  // The choice once the list closes on another one than it opened on, for a
  // screen that acts on it, such as one that goes to another address. The
  // arrow keys walk the list: a screen drawn anew on each of them closed the
  // list under the keyboard (found in a review of the whole code). Only
  // Enter or a tap picks: any other close (Escape, a press or the focus
  // elsewhere) goes back to the choice the list opened on, since a press on
  // Back closed the list first, and its pick drew the page anew under the
  // press (CodeRabbit on the repair).
  onPicked?: (value: V) => void;
}

export interface Select<V extends string> {
  root: HTMLElement;
  button: HTMLButtonElement;
  value: () => V;
  setValue: (value: V) => void;
}

export function select<V extends string>({ label, name, options, value, hint, onChange, onPicked }: SelectOptions<V>): Select<V> {
  const id = uniqueId(name);
  const labelId = `${id}-label`;
  const valueId = `${id}-value`;
  const listId = `${id}-list`;
  const hintId = `${id}-hint`;
  const described = hint ? { "aria-describedby": hintId } : {};
  let current = value;
  // Shows a choice, as the screen sets it or as a close without a pick
  // puts it back.
  const choose = (next: V) => {
    current = next;
    shown.textContent = labelOf(next);
    for (const [key, radio] of radios) radio.checked = key === next;
  };
  // The choice when the list opened, and whether Enter or a tap closes it.
  let opened = value;
  let picking = false;
  const labelOf = (wanted: V) => options.find((option) => option.value === wanted)?.label ?? "";

  const shown = el("span", { class: "select__value", attrs: { id: valueId } }, labelOf(current));
  const radios = new Map<V, HTMLInputElement>();
  const list = el(
    "fieldset",
    { class: "select__options", attrs: { id: listId, ...described } },
    el("legend", { class: "visually-hidden" }, label),
    ...options.map((option) => {
      const radioId = uniqueId(name);
      const radio = el("input", {
        class: "visually-hidden",
        // Under the name the screen gave, so a form reads the choice there.
        attrs: { type: "radio", id: radioId, name, value: option.value, ...(option.value === current ? { checked: "" } : {}) },
        on: {
          change: () => {
            current = option.value;
            shown.textContent = option.label;
            onChange?.(option.value);
          },
        },
      });
      radios.set(option.value, radio);
      return el("span", { class: "select__option" }, radio, el("label", { attrs: { for: radioId } }, option.label));
    }),
  );
  const opener = el(
    "button",
    {
      class: "select__button",
      attrs: { type: "button", "aria-controls": listId, "aria-labelledby": `${labelId} ${valueId}`, ...described },
      on: {
        click: () => {
          if (panel.isOpen()) {
            panel.close();
            return;
          }
          opened = current;
          panel.open();
          (radios.get(current) ?? [...radios.values()][0])?.focus();
        },
      },
    },
    shown,
  );
  const control = el("div", { class: "field__control" }, opener, list);
  const panel = popup({
    root: control,
    panel: list,
    opener,
    onClose: () => {
      const pick = picking;
      picking = false;
      if (current === opened || !onPicked) return;
      if (pick) {
        onPicked(current);
        return;
      }
      choose(opened);
      onChange?.(opened);
    },
  });

  // A tap picks and closes: after this click, so the radio button under the
  // label is still there to take it. The arrow keys also click a radio
  // button, without a pointer: the list then stays open for the next arrow.
  list.addEventListener("click", (event) => {
    if (event.detail === 0) return;
    setTimeout(() => {
      picking = true;
      panel.close({ focus: true });
    });
  });
  list.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    picking = true;
    panel.close({ focus: true });
  });

  return {
    root: el(
      "div",
      { class: "field select" },
      el("span", { class: "field__label", attrs: { id: labelId } }, label),
      control,
      hint ? el("p", { class: "hint", attrs: { id: hintId } }, hint) : null,
    ),
    button: opener,
    value: () => current,
    setValue: (next) => choose(next),
  };
}

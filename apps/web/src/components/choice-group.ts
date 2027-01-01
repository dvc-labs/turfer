// A small set of choices: one of them is always on. As segments side by
// side, as segments of one width that go two by two where four do not fit
// (the language of the mails, on an iPhone SE), as line badges (pick a line
// quickly), as dots of colour (the colour of a line), or as a list under
// each other with an icon before the words (the theme in the menu of the
// header). Real radio buttons under Turfer's own style,
// so the keyboard and screen readers work as everywhere, and no browser draws
// its own list.
import { el, uniqueId } from "../dom.ts";
import { lineBadge, paintLine, setLineColour } from "./line-badge.ts";

export interface ChoiceGroupOptions<V extends string> {
  legend: string;
  name: string;
  // For lines the value is what the badge shows; the colour is the line's.
  // An icon stands before the words, for the eye only, such as the sun of
  // the light theme.
  // A choice that cannot be undone, such as a ride of a file that takes the
  // place of one's own, is red once chosen (tone "danger").
  options: readonly { value: V; label: string; colour?: string | undefined; icon?: Element | undefined; tone?: "danger" | undefined }[];
  value: V | null;
  onChange: (value: V) => void;
  look?: "segments" | "grid" | "lines" | "swatches" | "list";
  // The legend is always read; it shows only when asked.
  legendShown?: boolean;
}

export function choiceGroup<V extends string>({
  legend,
  name,
  options,
  value,
  onChange,
  look = "segments",
  legendShown = false,
}: ChoiceGroupOptions<V>): HTMLFieldSetElement {
  const face = (option: ChoiceGroupOptions<V>["options"][number]): (Node | string)[] => {
    if (look === "lines") return [lineBadge({ line: option.value, name: option.label, colour: option.colour })];
    if (look === "swatches") {
      const dot = el("span", { class: "swatch" });
      paintLine(dot, option.colour);
      return [dot, el("span", { class: "visually-hidden" }, option.label)];
    }
    return option.icon ? [option.icon, el("span", {}, option.label)] : [option.label];
  };
  return el(
    "fieldset",
    { class: look === "segments" ? "choice-group" : `choice-group choice-group--${look}` },
    el("legend", { class: legendShown ? "choice-group__legend" : "visually-hidden" }, legend),
    el(
      "div",
      { class: "choice-group__options" },
      ...options.map((option) => {
        const id = uniqueId(name);
        const radio = el("input", {
          class: "visually-hidden",
          attrs: { type: "radio", id, name, value: option.value, ...(option.value === value ? { checked: "" } : {}) },
          on: { change: () => onChange(option.value) },
        });
        const classes = option.tone === "danger" ? "choice-group__option choice-group__option--danger" : "choice-group__option";
        return el("span", { class: classes }, radio, el("label", { attrs: { for: id } }, ...face(option)));
      }),
    ),
  );
}

// Gives the badge of one line in a group of lines another colour from the
// screen, as when a colour is picked for that line and not kept yet. Without
// a colour, the badge is Turfer's yellow; a value the group does not offer
// changes nothing.
export function setChoiceColour(group: HTMLFieldSetElement, value: string, colour: string | null | undefined): void {
  const radio = [...group.querySelectorAll<HTMLInputElement>("input[type=radio]")].find((candidate) => candidate.value === value);
  const badge = radio?.parentElement?.querySelector<HTMLElement>(".line-badge");
  if (badge) setLineColour(badge, colour);
}

// Shows only the choices with these values, as the lines that stop where a
// ride boards; null shows every choice again. A choice that is not shown
// keeps whether it is on: the screen says which ones it shows, and keeps
// the one that is on among them. A hidden choice is out of the way of the
// keyboard and of a screen reader too.
export function showChoices(group: HTMLFieldSetElement, values: ReadonlySet<string> | null): void {
  for (const radio of group.querySelectorAll<HTMLInputElement>("input[type=radio]")) {
    const option = radio.parentElement;
    if (option) option.hidden = values !== null && !values.has(radio.value);
  }
}

// Sets the choice from the screen, as when a field next to the group names
// another line. Null, or a value the group does not offer, leaves none on.
export function setChoice(group: HTMLFieldSetElement, value: string | null): void {
  for (const radio of group.querySelectorAll<HTMLInputElement>("input[type=radio]")) radio.checked = radio.value === value;
}

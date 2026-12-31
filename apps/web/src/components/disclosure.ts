// A part of a screen that stays folded until someone asks for it, such as
// the stops and distances per line. A real details element, so the keyboard
// and screen readers know it.
import { el, uniqueId } from "../dom.ts";

export interface DisclosureOptions {
  summary: string;
  children: (Node | null | false)[];
  open?: boolean;
}

export function disclosure({ summary, children, open = false }: DisclosureOptions): HTMLDetailsElement {
  return el(
    "details",
    { class: "disclosure", attrs: open ? { open: "" } : {} },
    el("summary", {}, summary),
    el("div", { class: "disclosure__content" }, ...children),
  );
}

export interface DisclosureButtonOptions {
  label: string;
  // The part it opens and closes, wherever it stands on the screen.
  part: HTMLElement;
  open?: boolean;
}

// The same, for a part that stands apart from its button, such as
// registering on sign-in: the button stands in the row of the main action,
// where it takes no line of its own, also on a phone turned sideways, and
// the part under it. A real button that says whether its part is open and
// which part that is; until then the part is hidden, also from the keyboard
// and screen readers. Opened, the part is scrolled into view.
export function disclosureButton({ label, part, open = false }: DisclosureButtonOptions): HTMLButtonElement {
  if (part.id === "") part.id = uniqueId("part");
  const control = el("button", { class: "button button--text disclosure-button", attrs: { type: "button", "aria-controls": part.id } }, label);
  const show = (shown: boolean) => {
    control.setAttribute("aria-expanded", String(shown));
    part.hidden = !shown;
  };
  show(open);
  control.addEventListener("click", () => {
    const opening = part.hidden !== false;
    show(opening);
    // Not in every test browser.
    if (opening) part.scrollIntoView?.({ block: "nearest" });
  });
  return control;
}

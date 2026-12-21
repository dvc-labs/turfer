// A button. One primary button per screen; secondary for the rest, danger for
// what wipes something, text for a small action in a row or in the header.
import { el } from "../dom.ts";

export interface ButtonOptions {
  label: string;
  kind?: "primary" | "secondary" | "danger" | "text";
  // Compact for a small action beside something else, such as "now".
  size?: "regular" | "compact";
  // As wide as the block it stands in.
  wide?: boolean;
  type?: "button" | "submit";
  disabled?: boolean;
  // What a screen reader says when the label alone is too short, such as "−".
  name?: string;
  onClick?: (event: MouseEvent) => void;
}

export function button({
  label,
  kind = "primary",
  size = "regular",
  wide = false,
  type = "button",
  disabled = false,
  name,
  onClick,
}: ButtonOptions): HTMLButtonElement {
  const classes = ["button", `button--${kind}`, size === "compact" && "button--compact", wide && "button--wide"];
  return el(
    "button",
    {
      class: classes.filter(Boolean).join(" "),
      attrs: { type, ...(disabled ? { disabled: "" } : {}), ...(name ? { "aria-label": name } : {}) },
      ...(onClick ? { on: { click: onClick } } : {}),
    },
    label,
  );
}

// While a button waits for the server it says so and takes no second click.
export function setBusy(target: HTMLButtonElement, busy: boolean): void {
  target.disabled = busy;
  if (busy) target.setAttribute("aria-busy", "true");
  else target.removeAttribute("aria-busy");
}

// The cross that closes something, such as a message: drawn by Turfer, the
// same in every theme, with a name for a screen reader.
export function closeButton({ name, onClick }: { name: string; onClick: () => void }): HTMLButtonElement {
  return el("button", { class: "button button--close", attrs: { type: "button", "aria-label": name }, on: { click: onClick } });
}

// Buttons that belong together. The main action always comes first, on every
// screen and in every dialog, and there is at most one.
export function buttonRow(...buttons: HTMLButtonElement[]): HTMLElement {
  const main = buttons.filter((candidate) => candidate.classList.contains("button--primary"));
  if (main.length > 1) throw new Error("A row of buttons has one main action");
  return el("div", { class: "button-row" }, ...main, ...buttons.filter((candidate) => !main.includes(candidate)));
}

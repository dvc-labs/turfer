// A button. One primary button per screen; secondary for the rest, danger for
// what wipes something.
import { el } from "../dom.ts";

export interface ButtonOptions {
  label: string;
  kind?: "primary" | "secondary" | "danger";
  type?: "button" | "submit";
  onClick?: (event: MouseEvent) => void;
}

export function button({ label, kind = "primary", type = "button", onClick }: ButtonOptions): HTMLButtonElement {
  return el("button", { class: `button button--${kind}`, attrs: { type }, ...(onClick ? { on: { click: onClick } } : {}) }, label);
}

// The block of a line, in the colour of that line. Every block is as big as
// the one of line 34; a longer name gets smaller letters. The colour is data
// of the account, so it reaches the stylesheet as a variable on the element.
import { HexColor } from "@turfer/core";
import { el } from "../dom.ts";

// How light a colour is, from 0 to 1, as WCAG counts it.
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Above this, dark letters contrast more with the colour than white ones.
const darkLettersFrom = 0.2;

// The letters that read best on a colour: dark ones or light ones.
export const lettersOn = (colour: string): "dark" | "light" => (luminance(colour) > darkLettersFrom ? "dark" : "light");

// Gives an element the colour of a line and the letters that read best on it.
// Anything that is not a colour is left out: the block keeps Turfer's yellow.
export function paintLine(target: HTMLElement, colour: string | undefined): void {
  if (!colour || !HexColor.safeParse(colour).success) return;
  target.style.setProperty("--line-colour", colour);
  target.style.setProperty("--on-line-colour", lettersOn(colour) === "dark" ? "var(--on-accent)" : "var(--on-signal)");
}

// Gives a badge on show another colour, such as one just picked on a screen
// and not kept yet, so the pick shows at once. Without a colour, or with
// what is not one, the badge is Turfer's yellow again.
export function setLineColour(badge: HTMLElement, colour: string | null | undefined): void {
  badge.style.removeProperty("--line-colour");
  badge.style.removeProperty("--on-line-colour");
  paintLine(badge, colour ?? undefined);
}

export interface LineBadgeOptions {
  // What stands in the block: "34", "70a".
  line: string;
  // What a screen reader says: "Lijn 34".
  name: string;
  colour?: string | undefined;
}

export function lineBadge({ line, name, colour }: LineBadgeOptions): HTMLElement {
  const badge = el(
    "span",
    { class: line.length > 3 ? "line-badge line-badge--small" : "line-badge" },
    el("span", { attrs: { "aria-hidden": "true" } }, line),
    el("span", { class: "visually-hidden" }, name),
  );
  paintLine(badge, colour);
  return badge;
}

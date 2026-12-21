// The palette of the shared blocks: every colour a block may use, by the
// name a stylesheet uses, with its value in each theme. It is read from the
// text of tokens.css itself (see tokens.ts), so it cannot drift from what
// the blocks really get. For the overview of the blocks; the app itself
// never shows it.
import { el } from "../dom.ts";
import { paintLine } from "./line-badge.ts";

export interface ThemeColours {
  theme: string;
  // Name and value, in the order of the stylesheet.
  colours: [name: string, value: string][];
}

// The colour variables of each theme, from its block :root[data-theme="..."].
export function themeColours(css: string): ThemeColours[] {
  return [...css.matchAll(/\[data-theme="([\w-]+)"\][^{]*\{([^}]*)\}/g)].map(([, theme = "", block = ""]) => ({
    theme,
    colours: [...block.matchAll(/(--[\w-]+):\s*(#[0-9A-Fa-f]{6})\s*;/g)].map(([, name = "", value = ""]) => [name, value]),
  }));
}

export interface PaletteOptions {
  label: string;
  // The text of tokens.css.
  css: string;
  // The themes to show, in this order, each with its name: { light: "Licht" }.
  themes: Record<string, string>;
  // What a colour is for, by its name.
  uses?: Record<string, string>;
}

export function palette({ label, css, themes, uses = {} }: PaletteOptions): HTMLElement {
  const read = themeColours(css);
  const shown = Object.entries(themes).flatMap(([theme, name]) => {
    const found = read.find((entry) => entry.theme === theme);
    return found ? [{ name, colours: new Map(found.colours) }] : [];
  });
  const names = read[0]?.colours.map(([name]) => name) ?? [];

  return el(
    "ul",
    { class: "palette", attrs: { "aria-label": label } },
    ...names.map((name) =>
      el(
        "li",
        { class: "palette__colour" },
        el(
          "div",
          { class: "palette__what" },
          el("p", { class: "palette__name" }, name),
          uses[name] ? el("p", { class: "palette__use" }, uses[name]) : null,
        ),
        el(
          "div",
          { class: "palette__values" },
          ...shown.map((theme) => {
            const value = theme.colours.get(name) ?? "";
            const chip = el("span", { class: "palette__chip", attrs: { "aria-hidden": "true" } });
            paintLine(chip, value);
            return el(
              "span",
              { class: "palette__value" },
              chip,
              el("span", { class: "palette__theme" }, theme.name),
              el("span", { class: "palette__code" }, value),
            );
          }),
        ),
      ),
    ),
  );
}

// The colours of the design live as variables, one set per theme, and every
// pair that is read together passes WCAG AA. The dark values come from the
// first prototype; the light theme is derived from them.
import { readdirSync, readFileSync } from "node:fs";
import { themes } from "@turfer/core";
import { describe, expect, it } from "vitest";

const styles = new URL("../../apps/web/src/styles/", import.meta.url);
const tokens = readFileSync(new URL("tokens.css", styles), "utf8");

// The variables of each theme, from its block :root[data-theme="..."] { }.
function themeVariables(theme: string): Map<string, string> {
  const block = new RegExp(`\\[data-theme="${theme}"\\][^{]*\\{([^}]*)\\}`).exec(tokens)?.[1] ?? "";
  return new Map([...block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map(([, name = "", value = ""]) => [name, value]));
}

// WCAG 2 contrast ratio between two colours.
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const channel = parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

// The colours that are read as text on the page, a card or a field: 4.5:1,
// signals too. "Behaald" in --good had 4.06:1 on a card in the dark theme,
// as in the artefact, while the test held --good to 3:1 only (M1 of the UI
// review of 3.9a).
// A real time that differs from the plan is red when late and blue when
// early, as in the artefact (L9 of the UI review of 3.9a): text too.
const asText = ["--text", "--text-soft", "--heading", "--error", "--good", "--warning", "--delay-late", "--delay-early"];
// The colours that are read as text on a fill of their own: the accent, the
// yellow block of the name, a message, a signal, a red danger button under
// the pointer (--background), the sign of a message (--message).
const onFills = ["--on-accent", "--on-title", "--on-message", "--on-signal", "--background", "--message"];
// Example text in an empty field: never what was typed, so a border colour.
const placeholder = "--muted";

// What is read as text needs 4.5:1; borders, focus rings and markers 3:1.
const pairs: [string[], string[], number][] = [
  [asText, ["--background", "--surface"], 4.5],
  [["--on-accent"], ["--accent", "--accent-strong"], 4.5],
  [["--on-signal"], ["--late", "--on-time"], 4.5],
  [["--focus", "--muted", "--good", "--warning", "--error"], ["--background", "--surface"], 3],
  // A message is a block of its own in the style of the theme. Its text, its
  // accents and the sign on them are read on that block.
  [["--on-message", "--message-good", "--message-warning", "--message-error"], ["--message"], 4.5],
  // The neutral line round a plain message sets it apart, both from its own
  // block and from the page under it.
  [["--message-line"], ["--message", "--background"], 3],
];

describe("colour variables", () => {
  it("exist for every theme, with the same names", () => {
    const names = [...themeVariables("dark").keys()].sort();

    expect(names.length).toBeGreaterThan(15);
    for (const theme of themes) {
      expect([...themeVariables(theme).keys()].sort(), theme).toEqual(names);
    }
  });

  it("keep the values of the artefact for the dark theme", () => {
    expect(Object.fromEntries(themeVariables("dark"))).toMatchObject({
      "--background": "#1E2224",
      "--surface": "#2A2F32",
      "--line": "#444B4F",
      "--deep": "#121516",
      "--text": "#F7F7F9",
      "--text-soft": "#CED2D5",
      "--muted": "#757D82",
      "--accent": "#FFD800",
      "--on-accent": "#1A1D1F",
      "--focus": "#0090D7",
      "--warning": "#F2A24F",
      "--error": "#FF8074",
      "--late": "#E40521",
      "--on-time": "#0056A4",
    });
  });

  // The colours of a real time are those of the artefact in the dark themes,
  // and darker in the light theme, to read on light.
  it("give a real time the red and the blue of the artefact in the dark themes", () => {
    for (const theme of ["dark", "oled"]) {
      expect(themeVariables(theme).get("--delay-late"), theme).toBe("#FF8074");
      expect(themeVariables(theme).get("--delay-early"), theme).toBe("#6CC4F5");
    }
    expect(themeVariables("light").get("--delay-late")).toBe(themeVariables("light").get("--error"));
    expect(themeVariables("light").get("--delay-early")).toBe(themeVariables("light").get("--on-time"));
  });

  // One exception, for text that must be read: the green of the artefact,
  // #19A070, had 4.06:1 on a card. A little lighter it has 4.98:1 and stays
  // green (Beslissingen 2026-12-30).
  it("make the green of the artefact a little lighter in the dark themes, to read as text on a card", () => {
    expect(themeVariables("dark").get("--good")).toBe("#20B27E");
    expect(themeVariables("oled").get("--good")).toBe("#20B27E");
  });

  // Every colour a stylesheet gives to text is one that is checked: read on
  // the page and a card at 4.5:1, or on a fill of its own.
  it("check every colour that a stylesheet gives to text", () => {
    const used = new Set<string>();
    for (const file of readdirSync(styles).filter((name) => name.endsWith(".css"))) {
      for (const [, name = ""] of readFileSync(new URL(file, styles), "utf8").matchAll(/(?:^|[;{\s])color:\s*var\((--[\w-]+)\)/g)) used.add(name);
    }

    expect(used.size).toBeGreaterThan(5);
    expect([...used].filter((name) => !asText.includes(name) && !onFills.includes(name) && name !== placeholder)).toEqual([]);
  });

  // The big title is flat: dark letters on a block of Turfer's yellow, the
  // same in every theme. Yellow letters alone cannot be read on light.
  it("keep the big title a flat yellow block with readable letters in every theme", () => {
    for (const theme of themes) {
      const colours = themeVariables(theme);
      expect(colours.get("--title"), theme).toBe("#FFD800");
      expect(contrast(colours.get("--on-title") ?? "", colours.get("--title") ?? ""), theme).toBeGreaterThanOrEqual(4.5);
    }
    expect(tokens).not.toContain("--title-outline");
  });

  // Dark (OLED): pure black, so an OLED screen switches those pixels off.
  // Cards are a little lighter, to keep the blocks apart; the accents and
  // the signals are those of the dark theme.
  it("give the OLED theme a black background, lighter cards and the accents of the dark theme", () => {
    const [oled, dark] = [themeVariables("oled"), themeVariables("dark")];

    expect(oled.get("--background")).toBe("#000000");
    expect(contrast(oled.get("--surface") ?? "", "#000000")).toBeGreaterThan(1.1);
    expect(oled.get("--surface")).not.toBe(dark.get("--surface"));
    for (const name of ["--text", "--accent", "--on-accent", "--heading", "--focus", "--good", "--warning", "--error", "--late", "--on-time"]) {
      expect(oled.get(name), name).toBe(dark.get(name));
    }
    expect(/\[data-theme="oled"\][^{]*\{\s*color-scheme:\s*dark/.test(tokens)).toBe(true);
  });

  // A message stands out in the style of its theme: in the dark theme as a
  // block of Dark (OLED), in Dark (OLED) as a block of the dark theme, and in
  // the light theme as a white card. Never the colours of the page turned
  // around, which made it light on every dark theme.
  it("give a message the block of the theme next to it", () => {
    const [light, dark, oled] = [themeVariables("light"), themeVariables("dark"), themeVariables("oled")];

    expect(dark.get("--message")).toBe(oled.get("--background"));
    expect(oled.get("--message")).toBe(dark.get("--background"));
    expect(light.get("--message")).toBe(light.get("--surface"));
    for (const theme of [light, dark, oled]) {
      expect(theme.get("--on-message")).toBe(theme.get("--text"));
      expect(theme.get("--message-line")).toBe(theme.get("--muted"));
      for (const signal of ["good", "warning", "error"]) {
        expect(theme.get(`--message-${signal}`), signal).toBe(theme.get(`--${signal}`));
      }
    }
    expect(tokens).not.toContain("--inverse");
  });

  it("give the light theme its soft, warm background", () => {
    expect(themeVariables("light").get("--background")).toBe("#F6F3EA");
  });

  it.each([...themes])("pass WCAG AA in the %s theme", (theme) => {
    const colours = themeVariables(theme);
    for (const [foregrounds, backgrounds, minimum] of pairs) {
      for (const foreground of foregrounds) {
        for (const background of backgrounds) {
          const ratio = contrast(colours.get(foreground) ?? "", colours.get(background) ?? "");
          expect(ratio, `${foreground} on ${background}`).toBeGreaterThanOrEqual(minimum);
        }
      }
    }
  });

  it("are the only place with a colour value", () => {
    for (const file of readdirSync(styles).filter((name) => name !== "tokens.css")) {
      expect(readFileSync(new URL(file, styles), "utf8"), file).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    }
  });

  // A colour written another way escapes the themes just the same: by its
  // name, or with a newer function of CSS. Not even tokens.css uses them, so
  // every colour is a hex value that the contrast tests can read.
  it("are never a colour by name or by a colour function", () => {
    for (const file of readdirSync(styles).filter((name) => name.endsWith(".css"))) {
      const css = readFileSync(new URL(file, styles), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(css, file).not.toMatch(/\b(oklch|oklab|lab|lch|hwb|color|color-mix|light-dark|device-cmyk)\(/i);
      // The declarations inside each rule, not its selector.
      const declarations = [...css.matchAll(/\{([^{}]*)\}/g)].flatMap(([, body = ""]) => body.split(";"));
      for (const declaration of declarations) {
        const [property = "", ...value] = declaration.split(":");
        const words = value.join(":").toLowerCase().match(/[a-z]+/g) ?? [];
        expect(words.filter((word) => colourNames.has(word)), `${file}: ${property.trim()}`).toEqual([]);
      }
    }
  });
});

// The named colours of CSS. transparent and currentColor are no colour of
// their own and stay allowed.
const colourNames = new Set(
  (
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown " +
    "burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan " +
    "darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred " +
    "darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink " +
    "deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold " +
    "goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush " +
    "lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey " +
    "lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime " +
    "limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen " +
    "mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin " +
    "navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise " +
    "palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue " +
    "saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow " +
    "springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen " +
    "canvas canvastext linktext visitedtext activetext buttonface buttontext buttonborder field fieldtext highlight " +
    "highlighttext selecteditem selecteditemtext mark marktext graytext accentcolor accentcolortext"
  ).split(" "),
);

// The colours of the design live as variables, one set per theme, and every
// pair that is read together passes WCAG AA. The dark values come from the
// Omnipas artefact; the light theme is derived from them.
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

// What is read as text needs 4.5:1; borders, focus rings and markers 3:1.
const pairs: [string[], string[], number][] = [
  [["--text", "--text-soft", "--heading", "--error"], ["--background", "--surface"], 4.5],
  [["--on-accent"], ["--accent", "--accent-strong"], 4.5],
  [["--on-signal"], ["--late", "--on-time"], 4.5],
  [["--focus", "--muted", "--good", "--warning", "--error"], ["--background", "--surface"], 3],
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
      "--good": "#19A070",
      "--warning": "#F2A24F",
      "--error": "#FF8074",
      "--late": "#E40521",
      "--on-time": "#0056A4",
    });
  });

  // The big title is Turfer's yellow in every theme. On a light background
  // yellow alone cannot be read, so there it gets a dark outline.
  it("keep the big title yellow, readable in every theme", () => {
    for (const theme of themes) {
      expect(themeVariables(theme).get("--title"), theme).toBe("#FFD800");
    }
    const dark = themeVariables("dark");
    expect(contrast(dark.get("--title") ?? "", dark.get("--background") ?? "")).toBeGreaterThanOrEqual(3);

    const light = themeVariables("light");
    expect(contrast(light.get("--title-outline") ?? "", light.get("--background") ?? "")).toBeGreaterThanOrEqual(3);
    expect(contrast(light.get("--title") ?? "", light.get("--title-outline") ?? "")).toBeGreaterThanOrEqual(3);
    const width = /\[data-theme="light"\][^{]*\{[^}]*--title-outline-width:\s*([\d.]+)(px|em)/.exec(tokens);
    expect(Number(width?.[1])).toBeGreaterThan(0);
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
});

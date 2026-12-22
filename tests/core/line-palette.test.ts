// The colours a Turfer can give a line: one list in one module, so a colour
// more is one line there and its name in the translations. Each one must be
// readable as a line badge, with the letters the badge picks.
import { readFileSync } from "node:fs";
import { HexColor, linePalette } from "@turfer/core";
import { dictionaries } from "@turfer/i18n";
import { describe, expect, it } from "vitest";
import { lettersOn } from "../../apps/web/src/components/line-badge.ts";

const tokens = readFileSync(new URL("../../apps/web/src/styles/tokens.css", import.meta.url), "utf8");
// The same in every theme: the letters on the accent and on a signal.
const token = (name: string) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i").exec(tokens)?.[1] ?? "";
const letters = { dark: token("--on-accent"), light: token("--on-signal") };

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

describe("the colours of a line", () => {
  it("are the twenty of the prototype, to begin with", () => {
    expect(linePalette.length).toBeGreaterThanOrEqual(20);
    expect(linePalette.slice(0, 3)).toEqual([
      { name: "red", color: "#E40521" },
      { name: "orange", color: "#EF7D00" },
      { name: "yellow", color: "#FFCC00" },
    ]);
  });

  it("are colours the API takes, each once, under a name of its own", () => {
    for (const { name, color } of linePalette) {
      expect(HexColor.safeParse(color).success, name).toBe(true);
      expect(name, name).toMatch(/^[a-z]+([A-Z][a-z]+)*$/);
    }
    expect(new Set(linePalette.map(({ color }) => color)).size).toBe(linePalette.length);
    expect(new Set(linePalette.map(({ name }) => name)).size).toBe(linePalette.length);
  });

  it("each read as a line badge: 4.5 to 1 with the letters the badge picks", () => {
    expect(letters).toEqual({ dark: "#1A1D1F", light: "#FFFFFF" });
    for (const { name, color } of linePalette) {
      expect(contrast(color, letters[lettersOn(color)]), `${name} ${color}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("each have a Dutch name", () => {
    const names = (dictionaries.nl["lineColour"] ?? {}) as Record<string, string>;

    expect(Object.keys(names).sort()).toEqual(linePalette.map(({ name }) => name).sort());
  });
});

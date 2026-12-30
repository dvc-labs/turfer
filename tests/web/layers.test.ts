// The layers of Turfer, by name, so that a new theme or a new block builds on
// them and cannot fall out (Beslissingen 2026-12-30, point 24 of the review
// of the shared blocks). The surfaces, from the bottom up: the page
// (--background); a block on it (--surface: card, tile, dialog, the list
// that opens under a field, the menu of the header); a control in a block,
// which steps back to the colour of the page; and a marked surface (--deep),
// apart from both without being picked. What lies over what: a stop of the
// line card over its line, then a list that opens and the menu, then a
// message, and a dialog over everything, in the top layer of the browser.
import { readFileSync } from "node:fs";
import { themes } from "@turfer/core";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../../apps/web/src/${file}`, import.meta.url), "utf8");
const [tokens, scale, blocks, layout] = [read("styles/tokens.css"), read("styles/scale.css"), read("styles/components.css"), read("styles/layout.css")];
const rule = (css: string, selector: string) =>
  new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? "";

function themeVariables(theme: string): Map<string, string> {
  const block = new RegExp(`\\[data-theme="${theme}"\\][^{]*\\{([^}]*)\\}`).exec(tokens)?.[1] ?? "";
  return new Map([...block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map(([, name = "", value = ""]) => [name, value]));
}

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const channel = parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe("the surfaces, from the bottom up", () => {
  it.each(themes.filter((theme) => theme !== "system"))("lay a block lighter than the page, and a marked surface apart from both, in %s", (theme) => {
    const colours = themeVariables(theme);
    const [page, block, marked] = ["--background", "--surface", "--deep"].map((name) => colours.get(name) ?? "");

    expect(luminance(block)).toBeGreaterThan(luminance(page));
    expect(marked).not.toBe(page);
    expect(marked).not.toBe(block);
  });

  // A block lies on the page; a control in a block steps back to the colour
  // of the page, so a field, a day of the month or a tile on a card stands
  // apart from the card around it, in every theme.
  it("give each block its surface", () => {
    for (const selector of [".card", ".tile", ".dialog", ".popup", ".choice-group__options"]) {
      expect(rule(blocks, selector), selector).toMatch(/background:\s*var\(--surface\)/);
    }
    for (const selector of [".field input,\n.select__button", ".segment-fields__input", ".toggle__input", ".month-grid__day", ".card .tile"]) {
      expect(rule(blocks, selector), selector).toMatch(/background:\s*var\(--background\)/);
    }
    expect(rule(blocks, ".month-grid__day--marked")).toMatch(/background:\s*var\(--deep\)/);
  });
});

describe("what lies over what", () => {
  const layer = (name: string) => Number(new RegExp(`--layer-${name}:\\s*(\\d+);`).exec(scale)?.[1] ?? Number.NaN);

  it("puts a stop of the line card under a list that opens, and that under a message", () => {
    expect(layer("raised")).toBeLessThan(layer("popup"));
    expect(layer("popup")).toBeLessThan(layer("toast"));
  });

  // Every z-index is one of the named layers: a number of its own would
  // fall somewhere between them, unseen.
  it("names the layer of everything that lies over something else", () => {
    const used = [...`${blocks}\n${layout}`.matchAll(/z-index:\s*([^;]+);/g)].map(([, value]) => value?.trim());

    expect(used.length).toBeGreaterThan(0);
    for (const value of used) expect(value).toMatch(/^var\(--layer-(raised|popup|toast)\)$/);
    expect(rule(blocks, ".popup")).toMatch(/z-index:\s*var\(--layer-popup\)/);
    expect(rule(blocks, ".toast")).toMatch(/z-index:\s*var\(--layer-toast\)/);
  });

  // The menu of the header opens as a list under a field does: the same
  // surface, the same layer, a line around it.
  it("opens the menu of the header on the layer of a list that opens", () => {
    expect(read("components/menu.ts")).toMatch(/\bpopup\(\{/);
    expect(read("components/popup.ts")).toMatch(/classList\.add\("popup"\)/);
  });

  // A dialog lies in the top layer of the browser, over a message too: it is
  // opened with showModal and has no z-index of its own. A message on show
  // stays under its shade, and is there again once it closes.
  it("opens a dialog over everything, in the top layer of the browser", () => {
    expect(read("components/dialog.ts")).toMatch(/\.showModal\(\)/);
    expect(rule(blocks, ".dialog")).not.toMatch(/z-index/);
    expect(rule(blocks, ".dialog::backdrop")).toMatch(/background:\s*var\(--backdrop\)/);
  });
});

// What the stylesheets do so the page looks the same in Chromium, Firefox and
// WebKit (Safari), also on a phone.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../../apps/web/src/styles/${file}`, import.meta.url), "utf8");
const rule = (css: string, selector: string) =>
  new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? "";

describe("styles across browsers", () => {
  // On iOS, 100vh counts the address bar that slides away, so the footnote
  // about De Lijn fell just below the screen. dvh is the height you see.
  it("make the page as tall as the visible screen", () => {
    expect(rule(read("base.css"), "body")).toMatch(/min-height:\s*100dvh/);
  });

  // iOS enlarges text by itself when a phone is turned sideways.
  it("keep iOS from resizing text", () => {
    expect(rule(read("base.css"), "html")).toMatch(/text-size-adjust:\s*100%/);
  });

  // Older Safari, Firefox and Chrome do not pass variables down to ::backdrop,
  // so its colour is a variable on ::backdrop itself.
  it("give the backdrop of a dialog a colour of its own", () => {
    expect(rule(read("tokens.css"), "::backdrop")).toMatch(/--backdrop:\s*#[0-9a-f]{6}/i);
    expect(rule(read("base.css"), ".dialog::backdrop")).toMatch(/background:\s*var\(--backdrop\)/);
  });

  // A coloured stripe along one side of a box reads as generic, made by a
  // machine. Messages are flat blocks, as in the prototype.
  it("draw a message without a stripe along its side, and without a shadow", () => {
    const base = read("base.css");

    expect(base).not.toMatch(/border-left(-color)?\s*:/);
    expect(rule(base, ".toast")).not.toMatch(/shadow|gradient/);
    expect(rule(base, ".notice")).not.toMatch(/shadow|gradient/);
  });

  // As in the prototype: the colours of the page turned around, so it stands
  // out in either theme without a colour of its own.
  it("draw the toast as a dark block on light, and a light one on dark", () => {
    const toast = rule(read("base.css"), ".toast");

    expect(toast).toMatch(/background:\s*var\(--text\)/);
    expect(toast).toMatch(/color:\s*var\(--background\)/);
    expect(toast).toMatch(/position:\s*fixed/);
  });

  it("draw the big title flat: dark letters on a yellow block, no outline or shadow", () => {
    const h1 = rule(read("base.css"), "h1");

    expect(h1).toMatch(/background:\s*var\(--title\)/);
    expect(h1).toMatch(/color:\s*var\(--on-title\)/);
    expect(h1).not.toMatch(/text-stroke|text-shadow|box-shadow|gradient/);
  });
});

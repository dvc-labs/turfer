// The page as Vite built it: a small entry that loads Temporal where the
// browser lacks it and then the app (apps/web/src/boot.ts). The page names
// the file of the app in its head, so that a browser fetches it at once,
// beside the entry. It does not name the polyfill: most browsers never need
// it. tests/build-web.ts builds the page before the tests run.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const build = new URL("../../apps/web/dist/", import.meta.url);
const page = readFileSync(new URL("index.html", build), "utf8");
const links = [...page.matchAll(/<link\b[^>]*>/g)].map(([tag]) => tag);
const announced = links.filter((tag) => /\brel="modulepreload"/.test(tag)).map((tag) => /\bhref="([^"]+)"/.exec(tag)?.[1] ?? "");

describe("the page that the server serves", () => {
  it("starts with the entry, which is small", () => {
    const entries = [...page.matchAll(/<script type="module"[^>]*\bsrc="([^"]+)"/g)].map(([, src = ""]) => src);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatch(/^\/assets\/index-[\w-]+\.js$/);
    expect(readFileSync(new URL(`.${entries[0] ?? ""}`, build)).byteLength).toBeLessThan(10_000);
  });

  it("names the file of the app in its head, so that a browser fetches it beside the entry", () => {
    expect(announced).toHaveLength(1);
    expect(announced[0]).toMatch(/^\/assets\/main-[\w-]+\.js$/);
    expect(existsSync(new URL(`.${announced[0] ?? ""}`, build))).toBe(true);
  });

  it("does not name the polyfill of Temporal: only a browser without Temporal fetches it", () => {
    expect(page).not.toContain("temporal-polyfill");
    expect(links.filter((tag) => /\brel="preload"/.test(tag)).every((tag) => /\bas="font"/.test(tag))).toBe(true);
  });
});

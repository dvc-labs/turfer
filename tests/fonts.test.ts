import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { glyphsOf } from "./woff2.ts";

const folder = new URL("../apps/web/src/assets/fonts/", import.meta.url);
const root = new URL("..", import.meta.url);

// The weights the design uses, and nothing more.
const fonts = [
  "barlow-400.woff2",
  "barlow-500.woff2",
  "barlow-600.woff2",
  "barlow-700.woff2",
  "barlow-condensed-600.woff2",
  "barlow-condensed-700.woff2",
  "barlow-condensed-800.woff2",
];

// Words with the accents of the four languages, in upper and lower case,
// because titles are often set in capitals.
const samples = {
  nl: "Eén café, coördinatie, ruïne, België",
  fr: "À bientôt, ça va! Élève, Noël, cœur, août, maïs, déjà, garçon, Œuvre, ÇA",
  de: "Grüße aus Köln: Äpfel, Öl, Übung, schön, Straße",
  en: "Naïve café, rôle, 12 € fare",
};

describe("self-hosted fonts", () => {
  it("holds Barlow 400 to 700 and Barlow Condensed 600 to 800, as WOFF2", () => {
    const files = readdirSync(folder).filter((file) => file !== "OFL.txt");

    expect(files.sort()).toEqual(fonts);
    for (const file of fonts) {
      expect(readFileSync(new URL(file, folder)).subarray(0, 4).toString("latin1"), file).toBe(
        "wOF2",
      );
    }
  });

  it("keeps the SIL Open Font License next to the files", () => {
    const license = readFileSync(new URL("OFL.txt", folder), "utf8");

    expect(license).toContain("SIL OPEN FONT LICENSE Version 1.1");
    expect(license).toContain("Copyright 2017 The Barlow Project Authors");
  });

  it.each(Object.entries(samples))("draws every character of the %s sample", (_language, text) => {
    for (const file of fonts) {
      const hasGlyph = glyphsOf(readFileSync(new URL(file, folder)));
      const missing = [...new Set(text)].filter((character) => !hasGlyph(character));

      expect(missing, file).toEqual([]);
    }
  });

  // The Latin subset stays small: no Greek, Cyrillic or Latin Extended.
  it("is the Latin subset only", () => {
    for (const file of fonts) {
      const hasGlyph = glyphsOf(readFileSync(new URL(file, folder)));

      expect(["ą", "α", "Ж"].filter(hasGlyph), file).toEqual([]);
    }
  });

  it("leaves no address of Google Fonts anywhere in the repository", () => {
    // Assembled here, so that this file does not match itself.
    const hosts = ["fonts.googleapis", "fonts.gstatic"].map((host) => `${host}.com`);
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\n")
      .filter((file) => file !== "" && existsSync(new URL(file, root)));

    const found = files.filter((file) => {
      const text = readFileSync(new URL(file, root), "latin1");
      return hosts.some((host) => text.includes(host));
    });

    expect(found).toEqual([]);
  });
});

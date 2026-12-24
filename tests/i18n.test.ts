// Translations: one file per language, t(), the browser's language with Dutch
// as the fallback, and formatting with Intl. Only Dutch is filled in; French,
// German and English follow in step 6.1.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createTranslator,
  dictionaries,
  formatDay,
  formatDistance,
  formatMoney,
  formatNumber,
  keysOf,
  missingKeys,
  pickLocale,
} from "@turfer/i18n";

const root = new URL("../", import.meta.url);

describe("t()", () => {
  it("gives the Dutch text for a key", () => {
    expect(createTranslator("nl").t("footer.copyright")).toBe("© 2026 Turfer");
  });

  it("falls back to Dutch for a language without a file yet", () => {
    expect(createTranslator("fr").t("footer.copyright")).toBe("© 2026 Turfer");
  });
});

describe("the language of the browser", () => {
  it.each([
    [["nl-BE", "en"], "nl"],
    [["nl"], "nl"],
    // No French file yet, so Dutch.
    [["fr-BE", "fr"], "nl"],
    [["ja"], "nl"],
    [[], "nl"],
  ])("%j gives %s", (preferred, locale) => {
    expect(pickLocale(preferred)).toBe(locale);
  });
});

describe("formatting with Intl", () => {
  it("writes a day out in Dutch, without shifting it", () => {
    expect(formatDay("2026-12-14", "nl")).toBe("14 december 2026");
    expect(formatDay("2027-03-28", "nl")).toBe("28 maart 2027");
  });

  it("writes numbers and distances the Belgian way", () => {
    expect(formatNumber(1234.5, "nl")).toBe("1.234,5");
    expect(formatDistance(12_345, "nl")).toBe("12,3 km");
    expect(formatDistance(800, "nl")).toBe("0,8 km");
    // Money is kept in whole cents, or a fraction of one per ride, and shown
    // in euros with two decimals, the sign kept to its figure.
    expect(formatMoney(2750, "nl")).toBe("€\u00a027,50");
    expect(formatMoney(237.5, "nl")).toBe("€\u00a02,38");
    expect(formatMoney(0, "nl")).toBe("€\u00a00,00");
  });
});

describe("translation keys", () => {
  it("finds a key that the code uses but no file has", () => {
    const source = 't("footer.copyright");\nt("does.not.exist", { n: 1 });\nt(\'also.missing\')';

    expect(missingKeys(source, dictionaries.nl)).toEqual(["does.not.exist", "also.missing"]);
  });

  it("are all in the Dutch file, for every key the web app uses", () => {
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "apps/web/src", "apps/web/gallery"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\n")
      .filter((file) => file.endsWith(".ts"));
    const used = files.flatMap((file) => missingKeys(readFileSync(new URL(file, root), "utf8"), dictionaries.nl));

    expect(files.length).toBeGreaterThan(0);
    expect(used).toEqual([]);
  });

  it("are the same in every language file", () => {
    for (const [locale, dictionary] of Object.entries(dictionaries)) {
      expect(keysOf(dictionary), locale).toEqual(keysOf(dictionaries.nl));
    }
  });
});

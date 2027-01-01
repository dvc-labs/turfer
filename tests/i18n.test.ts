// Translations: one file per language, t(), the browser's language with Dutch
// as the fallback, and formatting with Intl. Only Dutch is filled in; French,
// German and English follow in step 6.1.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  counted,
  createTranslator,
  dictionaries,
  formatDay,
  formatDecimal,
  formatDistance,
  formatList,
  formatMoney,
  formatNumber,
  keysOf,
  missingKeys,
  accountLocale, pickLocale,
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

// The mails are there in all four languages, the screens only in Dutch: a
// registration prefills the language of the mails from the browser apart
// from the language of the screens (Beslissingen 2027-01-01).
describe("the language of an account's mails, from the browser", () => {
  it.each([
    [["nl-BE", "en"], "nl"],
    [["fr-BE", "fr"], "fr"],
    [["de-AT"], "de"],
    [["en-GB", "fr"], "en"],
    [["ja", "EN-us"], "en"],
    [["ja"], "nl"],
    [[], "nl"],
  ])("%j gives %s", (preferred, locale) => {
    expect(accountLocale(preferred)).toBe(locale);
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

// One way to say a count, a number with a decimal and a list, for every
// screen: before, each screen picked the form of a count itself, in nine
// places, and two screens each had their own copy.
describe("counts, decimals and lists", () => {
  const { t } = createTranslator("nl");

  it("say one or more of something with the form that fits the count", () => {
    expect(counted(t, "count.rides", 1)).toBe("1 rit");
    expect(counted(t, "count.rides", 0)).toBe("0 ritten");
    expect(counted(t, "count.rides", 39)).toBe("39 ritten");
    expect(counted(t, "count.stops", 1)).toBe("1 halte");
    expect(counted(t, "count.lines", 2)).toBe("2 lijnen");
    expect(counted(t, "count.routes", 2)).toBe("2 routes");
    expect(counted(t, "count.segments", 1)).toBe("1 stukje");
  });

  it("pass the values of a text along with the count", () => {
    expect(counted(t, "export.preview.rides.beforeFirstDay", 2, { day: "1 december 2026" })).toContain("1 december 2026");
  });

  it("write a number with at most one decimal, the Belgian way", () => {
    expect(formatDecimal(2.345, "nl")).toBe("2,3");
    expect(formatDecimal(2, "nl")).toBe("2");
    expect(formatDecimal(1234.56, "nl")).toBe("1.234,6");
  });

  it("join a list with commas and en", () => {
    expect(formatList(["lijn 3", "halte Kerk", "de kleur"], "nl")).toBe("lijn 3, halte Kerk en de kleur");
    expect(formatList(["lijn 3"], "nl")).toBe("lijn 3");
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

// Every text of the Dutch file with the key it sits under.
function textsOf(dictionary: unknown, at = ""): [string, string][] {
  if (typeof dictionary === "string") return [[at, dictionary]];
  return Object.entries(dictionary as Record<string, unknown>).flatMap(([key, value]) => textsOf(value, at ? `${at}.${key}` : key));
}

describe("the words of Turfer", () => {
  // A button and the message about what it did use one verb: "Bewaar
  // opnieuw" in a message points at a button that says the same.
  it("keep with one verb, bewaren, on a button as in a message", () => {
    const other = textsOf(dictionaries.nl).filter(([, text]) => /opsla|opgesla|\bsla\b.*\bop\b/i.test(text));

    expect(other).toEqual([]);
    expect(createTranslator("nl").t("rideForm.save")).toBe("Rit bewaren");
    expect(createTranslator("nl").t("rideForm.saveEdit")).toBe("Wijziging bewaren");
    expect(createTranslator("nl").t("routeForm.save")).toBe("Route bewaren");
  });

  // The same words for the same thing on every list and form have one key:
  // with two, one copy changes and the other not.
  it("give the words that lists and forms share one key", () => {
    const keys = new Set(keysOf(dictionaries.nl));
    const copies = [
      "rides.line", "routes.line", "rides.to", "routes.to", "rides.wipe", "routes.wipe", "rides.edit", "routes.edit", "rides.undo", "routes.undo",
      "rides.undoBack", "routes.undoBack", "rides.undoNotBack", "routes.undoNotBack", "rides.undoTail.again", "routes.undoTail.again",
      "rides.notBackAs.conflict", "routes.notBackAs.conflict", "rideForm.modes.bus", "routes.count.one", "routes.many.route.one",
    ].filter((key) => keys.has(key));

    expect(copies).toEqual([]);
    const { t } = createTranslator("nl");
    expect([t("list.wipe"), t("list.edit"), t("message.undo"), t("network.modes.tram")]).toEqual(["Wis", "Bewerk", "Ongedaan maken", "Tram"]);
  });

  // Wis is a wipe for good, with Ongedaan maken. The route maker only takes
  // a stop out of the route; the stop stays.
  it("say Wis only for a wipe, never for a stop taken out of a route", () => {
    const routeMaker = textsOf(dictionaries.nl).filter(([key, text]) => key.startsWith("routeForm.") && /\bwis/i.test(text));

    expect(routeMaker).toEqual([]);
    expect(createTranslator("nl").t("routeForm.remove")).toBe("Haal weg");
    expect(createTranslator("nl").t("routeForm.removeName", { stop: "Kerk" })).toBe("Kerk uit de route halen");
  });
});

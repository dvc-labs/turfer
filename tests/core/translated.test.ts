// Text from the database that the admin writes per language, such as the
// name of a reward: Dutch is always there, and shows where a language has
// none of its own. The words of the screens stay in the translation files.
import { describe, expect, it } from "vitest";
import { Translated, inLanguage } from "@turfer/core";

describe("text in every language", () => {
  it("needs Dutch, and takes the other three languages", () => {
    expect(Translated.parse({ nl: "Eerste halte", fr: "Premier arrêt" })).toEqual({ nl: "Eerste halte", fr: "Premier arrêt" });
    expect(Translated.safeParse({ fr: "Premier arrêt" }).success).toBe(false);
    expect(Translated.safeParse({ nl: "" }).success).toBe(false);
  });

  it("knows no language Turfer does not speak, and no empty one", () => {
    expect(Translated.safeParse({ nl: "Eerste halte", es: "Primera parada" }).success).toBe(false);
    expect(Translated.safeParse({ nl: "Eerste halte", de: "" }).success).toBe(false);
    expect(Translated.safeParse({ nl: "Eerste halte", en: 3 }).success).toBe(false);
  });

  it("shows the language asked for, and Dutch where it has none", () => {
    const name = { nl: "Weekendrit", en: "Weekend ride" };

    expect(inLanguage(name, "en")).toBe("Weekend ride");
    expect(inLanguage(name, "nl")).toBe("Weekendrit");
    expect(inLanguage(name, "fr")).toBe("Weekendrit");
    expect(inLanguage(name, "de")).toBe("Weekendrit");
  });
});

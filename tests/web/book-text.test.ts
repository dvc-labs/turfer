// @vitest-environment happy-dom
// How every screen orders and names the lines and stops of the book. Before,
// the forms sorted lines and stops without a tie-break, and the lists with
// one, and a stop that was gone was "?" from t() on one screen, a "?" typed
// in the code on another and empty on a third.
import { type Line, type Stop } from "@turfer/core";
import { createTranslator } from "@turfer/i18n";
import { describe, expect, it } from "vitest";
import { byLineNumber, byNumber, byStopName, lineBadgeOf, lineNumberOf, stopNameOf, stopsBetween } from "../../apps/web/src/book-text.ts";

const { t } = createTranslator("nl");
const line = (id: string, public_number: string, mode: Line["mode"] = "bus") => ({ id, public_number, mode, version: 1, deleted: false }) as Line;
const stop = (id: string, name: string, municipality: string | null = null) => ({ id, name, municipality, version: 1, deleted: false }) as Stop;

describe("the order of lines and stops", () => {
  it("puts lines by their number as a person counts, then bus before tram, then by id", () => {
    const lines = [line("e", "10"), line("d", "2", "tram"), line("c", "2"), line("b", "70a"), line("a", "2")];

    expect([...lines].sort(byLineNumber("nl")).map((known) => known.id)).toEqual(["a", "c", "d", "e", "b"]);
  });

  it("puts numbers alone in the same order", () => {
    expect(["70a", "10", "2"].sort(byNumber("nl"))).toEqual(["2", "10", "70a"]);
  });

  it("puts stops by name, then by municipality, then by id", () => {
    const stops = [stop("d", "Markt", "Voorbeeldgem"), stop("c", "Kerk"), stop("b", "Markt", "Teststad"), stop("a", "Markt", "Teststad")];

    expect([...stops].sort(byStopName("nl")).map((known) => known.id)).toEqual(["c", "a", "b", "d"]);
  });
});

describe("the name of a line or stop", () => {
  const book = { lines: [line("l1", "3")], stops: [stop("s1", "Kerk")] };

  it("is its number or name while the book has it", () => {
    expect(lineNumberOf(t, book, "l1")).toBe("3");
    expect(stopNameOf(t, book, "s1")).toBe("Kerk");
  });

  it("is the word for unknown from the translations once it is gone, never a sign typed in the code", () => {
    expect(lineNumberOf(t, book, "gone")).toBe(t("rides.unknown"));
    expect(stopNameOf(t, book, "gone")).toBe(t("rides.unknown"));
  });
});

// The line in its colour with its name, and two stops with the arrow, the
// same on every screen: before, four screens built the badge by hand with
// two different keys, and two built the arrow.
describe("a line and two stops, as every screen shows them", () => {
  const book = { lines: [line("l1", "3")], colours: new Map([["l1", "#E40521"]]) };

  it("shows a line as its badge in its colour, named for a screen reader", () => {
    const badge = lineBadgeOf(t, book, "l1");

    expect(badge.textContent).toBe("3Lijn 3");
    expect(badge.style.getPropertyValue("--line-colour")).toBe("#E40521");
  });

  it("names a line that is gone with the word for unknown", () => {
    expect(lineBadgeOf(t, book, "gone").textContent).toContain(t("rides.unknown"));
  });

  it("shows two stops with the arrow between them, and says naar", () => {
    const shown = document.createElement("p");
    shown.append(...stopsBetween(t, "Teststad Station", "Teststad Markt"));

    expect(shown.textContent).toBe("Teststad Station →naar Teststad Markt");
    expect(shown.querySelector("[aria-hidden=true]")?.textContent).toBe("→");
  });
});

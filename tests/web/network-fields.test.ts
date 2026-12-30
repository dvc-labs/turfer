// @vitest-environment happy-dom
// The fields that pick a line, bus or tram, the colour of a line and a stop,
// and what a form does around a save, shared by the ride form and the route
// maker. Before, each form had its own copy of all of it (about 300 lines
// each), and the copies had begun to drift apart: the sort of the lists,
// the words of the fields, the keyboard after a check. The screens keep
// their own tests (ride-form.test.ts, route-form.test.ts); these test the
// shared parts once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiFailure } from "../../apps/web/src/api.ts";
import { idsOnce, notKeptText, saySignedOut } from "../../apps/web/src/form-save.ts";
import { knownLines, lineColour, lineField, lineNamed, modeNeed, modeQuestion, stopField, stopNamed, stopOptions } from "../../apps/web/src/network-fields.ts";
import { pendingWrite } from "../../apps/web/src/pending-write.ts";
import { appAround, fieldOf, lineOf, lines, network, still, stopOf, stops, t, texts, toast, today } from "./app-fixture.ts";
import { playedApi } from "./played-api.ts";

beforeEach(() => document.body.replaceChildren());
afterEach(() => vi.restoreAllMocks());

const tram3 = lineOf(5, "3", "tram");
const bus3Too = lineOf(6, "3");
const marketToo = stopOf(7, "Teststad Markt");
const book = { lines: [lines.three, lines.seventy, tram3], stops: [stops.church, stops.market, marketToo, stops.station] };

describe("the line a number means", () => {
  it("asks bus or tram for a number that is new, and for one that a bus and a tram carry", () => {
    expect(modeNeed(book, "12")).toBe("new");
    expect(modeNeed(book, "3")).toBe("both");
    expect(modeNeed(book, "70A")).toBeNull();
    expect(modeNeed(book, " ")).toBeNull();
  });

  it("is the line of the kind that was asked, and the one line of a number that one kind carries", () => {
    expect(lineNamed(book, "3", { mode: "tram", asked: true })?.id).toBe(tram3.id);
    expect(lineNamed(book, "3", { mode: "bus", asked: true })?.id).toBe(lines.three.id);
    // Bus or tram, which nobody answered, decides nothing.
    expect(lineNamed(book, "70a", { mode: "bus", asked: false })?.id).toBe(lines.seventy.id);
    expect(lineNamed(book, "12", { mode: "bus", asked: true })).toBeUndefined();
  });

  it("is never picked between two lines of one number and kind, unless the form opened with one", () => {
    const twice = { ...book, lines: [...book.lines, bus3Too] };

    expect(lineNamed(twice, "3", { mode: "bus", asked: true })).toBeNull();
    expect(lineNamed(twice, "3", { mode: "bus", asked: true, opensWith: bus3Too.id })?.id).toBe(bus3Too.id);
  });

  it("offers each number once, as a person counts", () => {
    expect(knownLines(book, "nl").map((line) => line.public_number)).toEqual(["3", "70a"]);
  });
});

describe("the stop a name means", () => {
  it("is the stop that was picked while it is there, and none once it is gone", () => {
    expect(stopNamed(book, "Teststad Markt", marketToo.id)?.id).toBe(marketToo.id);
    expect(stopNamed(book, "Teststad Markt", "gone")).toBeNull();
  });

  it("is the stop written exactly as typed first, then one the same without capitals and punctuation", () => {
    expect(stopNamed(book, "Voorbeeldgem Kerk", null)?.id).toBe(stops.church.id);
    expect(stopNamed(book, "voorbeeldgem-kerk", null)?.id).toBe(stops.church.id);
    expect(stopNamed(book, "Nieuwe Halte", null)).toBeUndefined();
    expect(stopNamed(book, " ", null)).toBeUndefined();
  });

  it("is never guessed between two stops of one name, unless the form opened with one", () => {
    expect(stopNamed(book, "Teststad Markt", null)).toBeNull();
    expect(stopNamed(book, "Teststad Markt", null, marketToo.id)?.id).toBe(marketToo.id);
  });

  it("is offered by name, then municipality, then id, with the municipality as a second line", () => {
    const withPlace = { stops: [stopOf(8, "Markt", "Voorbeeldgem"), stops.church] };

    expect(stopOptions(withPlace, "nl")).toEqual([
      { label: "Markt", value: withPlace.stops[0]!.id, detail: "Voorbeeldgem" },
      { label: "Voorbeeldgem Kerk", value: stops.church.id },
    ]);
  });
});

describe("the fields of a line and a stop", () => {
  it("have the same label and list heading in every form", async () => {
    const { app } = appAround(playedApi({ today, ...network }));
    await app.client.load();
    const line = lineField(app, { placeholder: "bv. 3", value: "", onChange: vi.fn() });
    const stop = stopField(app, { label: "Van", name: "from_stop", value: "" });
    document.body.append(line.root, stop.root);

    expect(fieldOf("Lijn")).toBe(line.input);
    expect(fieldOf("Van")).toBe(stop.input);
  });

  it("asks bus or tram with the hint that fits, and says nothing while nothing is asked", () => {
    const changed = vi.fn();
    const question = modeQuestion(app0(), { both: "rideForm.modeHintBoth", onChange: changed });
    document.body.append(question.root);

    expect(texts("legend")).toEqual([]);
    question.ask("new");
    expect(texts(".hint")).toEqual([t("network.modeHint")]);
    question.ask("both");
    expect(texts(".hint")).toEqual([t("rideForm.modeHintBoth")]);
    expect(question.mode()).toBe("bus");
  });
});

// An app without an API, for the blocks that read nothing.
const app0 = () => appAround(playedApi({ today, ...network })).app;

describe("the colour of a line", () => {
  it("shows the colour of the line that is meant, and writes only a colour that was picked", async () => {
    const api = playedApi({ today, ...network, lineColors: [{ line_id: lines.three.id, color: "#0056A4", version: 41, deleted: false }] });
    const { app } = appAround(api);
    await app.client.load();
    const colour = lineColour(app, { line: lines.three, onShow: vi.fn() });

    expect(colour.shown()).toBe("#0056A4");
    expect(colour.toWrite()).toBeNull();
    colour.show(lines.seventy);
    expect(colour.shown()).toBeNull();
  });

  it("writes a picked colour on the version it first saw, and reads the other once another device changed it", async () => {
    const colourRow = { line_id: lines.three.id, color: "#0056A4", version: 41, deleted: false };
    const api = playedApi({ today, ...network, lineColors: [colourRow] });
    const { app } = appAround(api);
    await app.client.load();
    const onShow = vi.fn();
    const colour = lineColour(app, { line: lines.three, onShow });
    document.body.append(colour.root);
    [...document.querySelectorAll<HTMLLabelElement>("fieldset label")].find((label) => label.textContent === "Rood")?.click();
    expect(onShow).toHaveBeenCalled();
    expect(colour.shown()).toBe("#E40521");
    expect(colour.toWrite()).toBe("#E40521");

    // Another device paints the line meanwhile: the write is a conflict, and
    // the colour of the other device shows, not picked.
    api.state.lineColors[0] = { ...colourRow, color: "#15882E", version: 990 };
    const tries = pendingWrite<{ colour: { lineId: string; color: string } }>();
    await expect(colour.paint(lines.three, colour.toWrite(), (write, request) => tries.send(write, request))).rejects.toBeInstanceOf(ApiFailure);
    expect(api.state.lineColors[0]?.color).toBe("#15882E");
    expect(await colour.readAfterConflict(lines.three.id, () => true, still)).toBe(true);
    expect(colour.shown()).toBe("#15882E");
    expect(colour.toWrite()).toBeNull();
  });
});

describe("what a form does around a save", () => {
  it("makes each id once, so that every try sends the same", () => {
    let n = 0;
    const ids = idsOnce(() => `id-${String(++n)}`);

    expect(ids.idFor("ride")).toBe("id-1");
    expect(ids.idFor("line 3 bus")).toBe("id-2");
    expect(ids.idFor("ride")).toBe("id-1");
    expect([...ids.made.keys()]).toEqual(["ride", "line 3 bus"]);
  });

  it("says why a write is not kept by its outcome first, then by its code", () => {
    const words = { unsure: "rideForm.error.notSaved", signedOut: "rideForm.error.signedOut", refused: "rideForm.error.refused", codes: { version_conflict: "rideForm.error.conflict" } } as const;

    expect(notKeptText(t, { code: "unreachable", outcome: "unsure" }, words)).toBe(t("rideForm.error.notSaved"));
    expect(notKeptText(t, { code: "outdated", outcome: "updated" }, words)).toBe(t("app.outdated"));
    expect(notKeptText(t, { code: "unauthenticated", outcome: "signedOut" }, words)).toBe(t("rideForm.error.signedOut"));
    expect(notKeptText(t, { code: "version_conflict", outcome: "conflict" }, words)).toBe(t("rideForm.error.conflict"));
    expect(notKeptText(t, { code: "bad_request", outcome: "refused" }, words)).toBe(t("rideForm.error.refused"));
  });

  it("offers to sign in again in a message that stays, and leaves the form as it is", () => {
    const { app } = appAround(playedApi({ today, ...network }));
    const expired = vi.spyOn(app.session, "expired").mockImplementation(() => undefined);
    saySignedOut(app, still);

    expect(toast()?.textContent).toContain(t("signIn.formStays"));
    expect(expired).not.toHaveBeenCalled();
    [...document.querySelectorAll<HTMLButtonElement>(".toast button")].find((button) => button.textContent === t("signIn.again"))?.click();
    expect(expired).toHaveBeenCalled();
  });
});

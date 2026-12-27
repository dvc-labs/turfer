// Finding a stop by part of its name, and the lines that stop there, as the
// screen of the stops shows them. Only the Turfer's own routes and rides
// count: no data from elsewhere. Made-up stops.
import { describe, expect, it } from "vitest";
import { findStops, linesAtStops } from "@turfer/core";

const id = (n: number) => `0190c8a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const stop = (n: number, name: string, municipality: string | null = null) => ({ id: id(n), name, municipality });
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "nl");

const markt = stop(1, "Markt");
const stationMarkt = stop(2, "Teststad Station Markt");
const marktplein = stop(3, "Marktplein");
// Holds "markt" inside a word, and comes first by name.
const kouterMarkt = stop(4, "Avelgem Vismarkt");
const kerk = stop(5, "Kerk", "Teststad");
const sintJan = stop(6, "Sint-Jansplein");
const stops = [kouterMarkt, kerk, marktplein, stationMarkt, sintJan, markt];

describe("finding a stop", () => {
  it("puts the stop named so first, then those that start with it, then a word that starts with it, then the rest", () => {
    expect(findStops(stops, "markt", byName)).toEqual([markt, marktplein, stationMarkt, kouterMarkt]);
  });

  // Written another way, the stop named so still comes first, before a name
  // that only starts with it, also where that name comes first by name.
  it("puts the stop named so first, also when it is written another way", () => {
    const baptist = stop(9, "Sint Jan Baptist");
    const jan = stop(10, "Sint-Jan");

    expect(findStops([baptist, jan], "sint jan", byName)).toEqual([jan, baptist]);
  });

  // Where the order by name says otherwise, the order of the kinds of
  // match wins: a name that starts with it before a word that starts with
  // it, and a name that holds it before a municipality that does.
  it("puts a name that starts with it before a word that does, and a name that holds it before a municipality", () => {
    const avelgem = stop(11, "Avelgem Markt");
    const plein = stop(12, "Marktplein");
    const abdij = stop(13, "Abdij", "Melle");
    const zwemellen = stop(14, "Zwemellen");

    expect(findStops([avelgem, plein], "markt", byName)).toEqual([plein, avelgem]);
    expect(findStops([abdij, zwemellen], "melle", byName)).toEqual([zwemellen, abdij]);
  });

  it("finds a name whatever the capitals, accents, spaces and punctuation", () => {
    expect(findStops(stops, "SINT jans", byName)).toEqual([sintJan]);
    expect(findStops([stop(7, "Gent Café Théâtre")], "cafe theatre", byName)).toHaveLength(1);
  });

  it("finds a stop by its municipality too, after the stops whose name holds it", () => {
    expect(findStops([...stops, stop(8, "Teststad Zuid")], "teststad", byName)).toEqual([stationMarkt, stop(8, "Teststad Zuid"), kerk]);
  });

  it("finds nothing for nothing typed, nor for punctuation alone", () => {
    expect(findStops(stops, "", byName)).toEqual([]);
    expect(findStops(stops, " - ", byName)).toEqual([]);
  });
});

describe("the lines that stop at a stop", () => {
  const [line3, line7, line9] = [id(11), id(12), id(13)];
  const route = (line_id: string, stop_ids: string[], deleted = false) => ({ line_id, stop_ids, deleted });
  const ride = (line_id: string, from_stop_id: string, to_stop_id: string, deleted = false) => ({ line_id, from_stop_id, to_stop_id, deleted });

  it("are the lines of the routes with the stop and of the rides from or to it, each once", () => {
    const lines = linesAtStops([route(line3, [markt.id, kerk.id]), route(line3, [kerk.id, markt.id])], [ride(line7, kerk.id, sintJan.id), ride(line3, markt.id, kerk.id)]);

    expect([...(lines.get(markt.id) ?? [])]).toEqual([line3]);
    expect([...(lines.get(kerk.id) ?? [])]).toEqual([line3, line7]);
    expect([...(lines.get(sintJan.id) ?? [])]).toEqual([line7]);
    expect(lines.get(marktplein.id)).toBeUndefined();
  });

  it("leave out wiped routes and rides", () => {
    const lines = linesAtStops([route(line9, [markt.id], true)], [ride(line9, kerk.id, markt.id, true)]);

    expect(lines.size).toBe(0);
  });
});

// Stops and segments as lines share them: one stop however its name is
// typed, and one segment per pair of neighbouring stops, whichever line runs
// there and in whichever direction. Made-up stops.
import { describe, expect, it } from "vitest";
import { nameKey, sameStop, segmentsOnRoute, stopPair } from "@turfer/core";

const id = (n: number) => `0190c8a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [station, market, church, bridge, park] = [id(1), id(2), id(3), id(4), id(5)];

const segment = (a: string, b: string, distance_m: number | null, deleted = false) => {
  const [stop_a_id, stop_b_id] = stopPair(a, b);
  return { stop_a_id, stop_b_id, distance_m, duration_s: 120, deleted };
};

describe("the name of a stop", () => {
  it("is the same with other capitals, accents, spaces or punctuation", () => {
    for (const typed of ["Teststad Sint-Jan", "teststad sint jan", "  Teststad   SINT–JAN ", "Teststad, Sint-Ján"]) {
      expect(nameKey(typed), typed).toBe("teststad sint jan");
    }
  });

  it("keeps letters of any alphabet and digits, so two names never meet by losing them", () => {
    expect(nameKey("Perron 1")).not.toBe(nameKey("Perron 2"));
    expect(nameKey("Ωmega")).not.toBe(nameKey("mega"));
    expect(nameKey("–!?")).toBe("");
  });
});

describe("two stops", () => {
  it("are one when the name and the municipality are", () => {
    const typed = { name: "Markt", municipality: "Teststad" };

    expect(sameStop(typed, { name: "MARKT", municipality: "teststad" })).toBe(true);
    expect(sameStop(typed, { name: "Markt", municipality: "Voorbeeldgem" })).toBe(false);
    expect(sameStop(typed, { name: "Markt", municipality: null })).toBe(false);
    expect(sameStop({ name: "Markt", municipality: null }, { name: "markt", municipality: null })).toBe(true);
    expect(sameStop(typed, { name: "Marktplein", municipality: "Teststad" })).toBe(false);
    // The name and the municipality never run together into one name.
    expect(sameStop({ name: "Markt", municipality: "Oost" }, { name: "Marktoost", municipality: null })).toBe(false);
    expect(sameStop({ name: "Markt Oost", municipality: "Zuid" }, { name: "Markt", municipality: "Oost Zuid" })).toBe(false);
  });
});

describe("a pair of stops", () => {
  it("is the same in both directions, also when an id is written in capitals", () => {
    const [a, b] = ["0190c8a0-0000-7000-8000-00000000000a", "0190c8a0-0000-7000-8000-00000000000b"];

    expect(stopPair(a, b)).toEqual([a, b]);
    expect(stopPair(b, a)).toEqual([a, b]);
    expect(stopPair(b.toUpperCase(), a)).toEqual([a, b]);
  });
});

describe("the segments on a route", () => {
  // Two lines that share the middle: station, market, church.
  const seventyA = [station, market, church, bridge];
  const seventyB = [park, church, market, station];
  const shared = segment(market, church, 600);
  const segments = [segment(station, market, 400), shared, segment(church, bridge, 900)];

  it("are the very same segment on two lines, also when the other line runs the other way", () => {
    const onA = segmentsOnRoute(seventyA, segments);
    const onB = segmentsOnRoute(seventyB, segments);

    expect(onA[1]).toEqual({ from_stop_id: market, to_stop_id: church, segment: shared });
    expect(onB[1]).toEqual({ from_stop_id: church, to_stop_id: market, segment: shared });
    expect(onB[1]?.segment).toBe(onA[1]?.segment);
  });

  it("follow the order of the stops, one fewer than there are stops, and say which one is unknown", () => {
    expect(segmentsOnRoute(seventyA, segments).map((part) => part.segment?.distance_m)).toEqual([400, 600, 900]);
    expect(segmentsOnRoute(seventyB, segments)[0]).toEqual({ from_stop_id: park, to_stop_id: church, segment: null });
  });

  it("follow a stop that moves: other pairs, other segments", () => {
    const moved = [market, station, church, bridge];

    expect(segmentsOnRoute(moved, segments).map((part) => part.segment?.distance_m ?? null)).toEqual([400, null, 900]);
  });

  it("leave out wiped segments, and are none for a route of one stop or of none", () => {
    expect(segmentsOnRoute([station, market], [segment(station, market, 400, true)])[0]?.segment).toBeNull();
    expect(segmentsOnRoute([station], segments)).toEqual([]);
    expect(segmentsOnRoute([], segments)).toEqual([]);
  });
});

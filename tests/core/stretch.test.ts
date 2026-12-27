// What a ride form may fill in by itself: the distance and the duration of a
// ride along a route, as the sum of its segments, and the distance someone
// typed before on the same pair of stops. Never an estimate. Made-up stops.
import { describe, expect, it } from "vitest";
import { earlierDistance, routeFor, routeInDoubt, routeStretch, stopPair, stretchAlong } from "@turfer/core";

const id = (n: number) => `0190c8a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [station, market, church, bridge, park] = [id(1), id(2), id(3), id(4), id(5)];
const [line3, line7] = [id(11), id(12)];

const segment = (a: string, b: string, distance_m: number | null, duration_s: number | null, deleted = false) => {
  const [stop_a_id, stop_b_id] = stopPair(a, b);
  return { stop_a_id, stop_b_id, distance_m, duration_s, deleted };
};
const route = (line_id: string, stop_ids: string[], deleted = false) => ({ line_id, stop_ids, deleted });

const routes = [route(line3, [station, market, church, bridge])];
const segments = [segment(station, market, 800, 120), segment(market, church, 1200, 180), segment(church, bridge, 500, 0)];

describe("a ride along a route", () => {
  it("is as long as its segments together, and takes as long", () => {
    expect(routeStretch(routes, segments, { line_id: line3, from_stop_id: station, to_stop_id: bridge })).toEqual({
      parts: 3,
      distance_m: 2500,
      duration_s: 300,
      withoutDistance: [],
      withoutDuration: [],
    });
  });

  it("counts only the part between the two stops, in either direction", () => {
    const there = routeStretch(routes, segments, { line_id: line3, from_stop_id: market, to_stop_id: bridge });
    const back = routeStretch(routes, segments, { line_id: line3, from_stop_id: bridge, to_stop_id: market });

    expect(there).toMatchObject({ parts: 2, distance_m: 1700, duration_s: 180 });
    expect(back).toMatchObject({ parts: 2, distance_m: 1700, duration_s: 180 });
  });

  it("has no sum while a segment is missing, and names the pairs in the order of the ride", () => {
    const known = [segment(station, market, 800, null), segment(church, bridge, null, 60)];

    expect(routeStretch(routes, known, { line_id: line3, from_stop_id: bridge, to_stop_id: station })).toEqual({
      parts: 3,
      distance_m: null,
      duration_s: null,
      withoutDistance: [
        [bridge, church],
        [church, market],
      ],
      withoutDuration: [
        [church, market],
        [market, station],
      ],
    });
  });

  it("does not count a wiped segment", () => {
    const wiped = [...segments.slice(0, 2), segment(church, bridge, 500, 0, true)];

    expect(routeStretch(routes, wiped, { line_id: line3, from_stop_id: church, to_stop_id: bridge })).toMatchObject({
      distance_m: null,
      duration_s: null,
    });
  });

  it("takes zero seconds as known: less than a minute", () => {
    expect(routeStretch(routes, segments, { line_id: line3, from_stop_id: church, to_stop_id: bridge })).toMatchObject({
      parts: 1,
      duration_s: 0,
    });
  });

  it.each([
    ["another line", { line_id: line7, from_stop_id: station, to_stop_id: bridge }],
    ["a stop that is not on the route", { line_id: line3, from_stop_id: station, to_stop_id: park }],
    ["the same stop twice", { line_id: line3, from_stop_id: market, to_stop_id: market }],
  ])("knows nothing for %s", (_name, ride) => {
    expect(routeStretch(routes, segments, ride)).toBeNull();
  });

  it("skips a wiped route, and takes the route of the line that has both stops", () => {
    const two = [route(line3, [station, market, park], true), route(line3, [park, church]), route(line3, [station, market, church])];

    expect(routeStretch(two, segments, { line_id: line3, from_stop_id: station, to_stop_id: church })).toMatchObject({ distance_m: 2000 });
    expect(routeStretch(two, segments, { line_id: line3, from_stop_id: station, to_stop_id: park })).toBeNull();
  });

  // Two routes of one line that run the same way between the same two stops,
  // along different stops: which one the ride took is not known, so nothing
  // is filled in.
  it("knows nothing when two routes of the line run the same way between the stops along different stops", () => {
    const two = [route(line3, [station, market, church]), route(line3, [station, bridge, church])];
    const known = [...segments, segment(station, bridge, 900, 60), segment(bridge, church, 900, 60)];
    const trip = { line_id: line3, from_stop_id: station, to_stop_id: church };

    expect(routeFor(two, trip)).toBeUndefined();
    expect(routeStretch(two, known, trip)).toBeNull();
    // Where both go the same way, there is no doubt.
    expect(routeStretch([...two, route(line3, [park, station, market])], known, { ...trip, to_stop_id: market })).toMatchObject({ distance_m: 800 });
  });

  // The two directions of a line are often two routes over the same stops.
  it("takes the route that runs in the direction of the ride when two routes share the way", () => {
    const there = route(line3, [station, market, church]);
    const back = route(line3, [church, market, station]);

    expect(routeFor([there, back], { line_id: line3, from_stop_id: church, to_stop_id: station })).toBe(back);
    expect(routeFor([there, back], { line_id: line3, from_stop_id: station, to_stop_id: market })).toBe(there);
    expect(routeStretch([there, back], segments, { line_id: line3, from_stop_id: church, to_stop_id: station })).toMatchObject({ parts: 2, distance_m: 2000 });
  });

  // A one-way street: the way back runs along other stops. The order of the
  // stops of a route is what the Turfer typed, so the route that runs the way
  // of the ride is the one it took, whatever the way back does.
  describe("when the two directions of a line go different ways", () => {
    const there = route(line3, [station, market, church]);
    const back = route(line3, [church, bridge, station]);
    const known = [segment(station, market, 800, 120), segment(market, church, 1200, 180), segment(church, bridge, 700, 90), segment(bridge, station, 900, 150)];

    it("takes the route that runs the way of the ride", () => {
      expect(routeFor([there, back], { line_id: line3, from_stop_id: station, to_stop_id: church })).toBe(there);
      expect(routeFor([back, there], { line_id: line3, from_stop_id: church, to_stop_id: station })).toBe(back);
      expect(routeStretch([there, back], known, { line_id: line3, from_stop_id: station, to_stop_id: church })).toMatchObject({
        parts: 2,
        distance_m: 2000,
        duration_s: 300,
      });
      expect(routeStretch([there, back], known, { line_id: line3, from_stop_id: church, to_stop_id: station })).toMatchObject({
        parts: 2,
        distance_m: 1600,
        duration_s: 240,
      });
    });

    it("knows nothing when two routes run the way of the ride along different stops", () => {
      const other = route(line3, [station, park, church]);
      const trip = { line_id: line3, from_stop_id: station, to_stop_id: church };

      expect(routeFor([there, other, back], trip)).toBeUndefined();
      expect(routeStretch([there, other, back], known, trip)).toBeNull();
      expect(routeInDoubt([there, other, back], trip)).toBe(true);
      // The way back has one route only: that one.
      expect(routeFor([there, other, back], { ...trip, from_stop_id: church, to_stop_id: station })).toBe(back);
    });

    it("takes a route the other way round only when no route runs the way of the ride, and those agree", () => {
      const trip = { line_id: line3, from_stop_id: church, to_stop_id: station };

      expect(routeFor([there], trip)).toBe(there);
      expect(routeFor([there, route(line3, [station, bridge, church])], trip)).toBeUndefined();
      expect(routeInDoubt([there, route(line3, [station, bridge, church])], trip)).toBe(true);
    });
  });

  it("is in doubt only when routes of the line have both stops and none is the one the ride took", () => {
    const there = route(line3, [station, market, church]);
    const trip = { line_id: line3, from_stop_id: station, to_stop_id: church };

    expect(routeInDoubt([there], trip)).toBe(false);
    expect(routeInDoubt([there, route(line3, [station, bridge, church], true)], trip)).toBe(false);
    expect(routeInDoubt([route(line7, [station, bridge, church]), there], trip)).toBe(false);
    expect(routeInDoubt([there], { ...trip, to_stop_id: park })).toBe(false);
    expect(routeInDoubt([there, route(line3, [station, bridge, church])], { ...trip, to_stop_id: station })).toBe(false);
  });

  it("names the route a ride takes, so the ride can point at it", () => {
    const two = [route(line3, [station, market, park], true), route(line7, [station, church]), route(line3, [station, market, church])];

    expect(routeFor(two, { line_id: line3, from_stop_id: church, to_stop_id: station })).toBe(two[2]);
    expect(routeFor(two, { line_id: line3, from_stop_id: station, to_stop_id: park })).toBeUndefined();
    expect(routeFor(two, { line_id: line3, from_stop_id: station, to_stop_id: station })).toBeUndefined();
  });
});

// The whole route at once, as the route maker and the list of routes show
// it: never a sum of part of it.
describe("a route from its first stop to its last", () => {
  it("is as long as all its segments together, and takes as long", () => {
    expect(stretchAlong([station, market, church, bridge], segments)).toEqual({ parts: 3, distance_m: 2500, duration_s: 300, withoutDistance: [], withoutDuration: [] });
  });

  it("has no sum while a segment is missing, and names the pairs that miss one", () => {
    const known = [segment(station, market, 800, 120), segment(market, church, null, 60)];

    expect(stretchAlong([station, market, church, bridge], known)).toEqual({
      parts: 3,
      distance_m: null,
      duration_s: null,
      withoutDistance: [
        [market, church],
        [church, bridge],
      ],
      withoutDuration: [[church, bridge]],
    });
  });

  it("has nothing to miss with one stop, and nothing at all with none", () => {
    expect(stretchAlong([station], segments)).toEqual({ parts: 0, distance_m: 0, duration_s: 0, withoutDistance: [], withoutDuration: [] });
    expect(stretchAlong([], segments)).toEqual({ parts: 0, distance_m: 0, duration_s: 0, withoutDistance: [], withoutDuration: [] });
  });
});

describe("the distance typed before on the same pair of stops", () => {
  const ride = (n: number, values: Partial<Parameters<typeof earlierDistance>[0][number]> = {}) => ({
    id: id(100 + n),
    service_date: "2026-12-10",
    planned_departure: "08:00",
    line_id: line3,
    from_stop_id: station,
    to_stop_id: church,
    distance_m: 2000,
    detour: false,
    deleted: false,
    version: n,
    ...values,
  });
  const asked = { line_id: line3, from_stop_id: station, to_stop_id: church };

  it("is taken from a ride between the same stops, in either direction", () => {
    expect(earlierDistance([ride(1)], asked)).toBe(2000);
    expect(earlierDistance([ride(1, { from_stop_id: church, to_stop_id: station })], asked)).toBe(2000);
  });

  it("is never taken from a detour, a wiped ride, a ride without a distance or the ride itself", () => {
    const rides = [ride(1, { detour: true }), ride(2, { deleted: true }), ride(3, { distance_m: null }), ride(4, { to_stop_id: bridge }), ride(5)];

    expect(earlierDistance(rides.slice(0, 4), asked)).toBeNull();
    expect(earlierDistance(rides, asked, { exceptId: id(105) })).toBeNull();
    expect(earlierDistance(rides, asked)).toBe(2000);
  });

  it("prefers a ride on the same line, and then the latest one", () => {
    const rides = [
      ride(1, { distance_m: 2100, service_date: "2026-12-12", line_id: line7 }),
      ride(2, { distance_m: 2000, service_date: "2026-12-03" }),
      ride(3, { distance_m: 1900, service_date: "2026-12-05", planned_departure: "07:00" }),
      ride(4, { distance_m: 1950, service_date: "2026-12-05", planned_departure: "09:30" }),
    ];

    expect(earlierDistance(rides, asked)).toBe(1950);
    expect(earlierDistance(rides, { ...asked, line_id: line7 })).toBe(2100);
    expect(earlierDistance(rides.slice(0, 1), asked)).toBe(2100);
  });

  // A ride logged for a day in the past must not take the distance of a ride
  // that came after it: that one was not typed "before".
  it("is never taken from a ride that came later than the ride that asks", () => {
    const rides = [
      ride(1, { distance_m: 1800, service_date: "2026-12-04", planned_departure: "08:00" }),
      ride(2, { distance_m: 1900, service_date: "2026-12-10", planned_departure: "07:00" }),
      ride(3, { distance_m: 2000, service_date: "2026-12-10", planned_departure: "18:00" }),
      ride(4, { distance_m: 2100, service_date: "2026-12-12", planned_departure: "08:00" }),
    ];
    const before = (service_date: string, planned_departure: string | null) => ({ before: { service_date, planned_departure } });

    expect(earlierDistance(rides, asked, before("2026-12-10", "09:00"))).toBe(1900);
    expect(earlierDistance(rides, asked, before("2026-12-10", "19:00"))).toBe(2000);
    expect(earlierDistance(rides, asked, before("2026-12-03", "09:00"))).toBeNull();
    // Without a departure time, the whole day counts as before.
    expect(earlierDistance(rides, asked, before("2026-12-10", null))).toBe(2000);
    // A ride of that day without a departure time counts as before too.
    expect(earlierDistance([ride(5, { distance_m: 1700, planned_departure: null })], asked, before("2026-12-10", "06:00"))).toBe(1700);
  });
});

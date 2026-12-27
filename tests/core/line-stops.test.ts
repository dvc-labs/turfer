// Which stops the lists of a ride form offer once its line is known: the
// stops of the routes of that line in the order a bus or tram passes them,
// and from a stop where it boarded, the stops after it per direction.
// Made-up stops.
import { describe, expect, it } from "vitest";
import { lineStops, stopsAhead } from "@turfer/core";

const id = (n: number) => `0190c8a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [station, market, church, bridge, mill, park, depot] = [id(1), id(2), id(3), id(4), id(5), id(6), id(7)];
const [line3, line7] = [id(11), id(12)];

const route = (line_id: string, stop_ids: string[], deleted = false) => ({ line_id, stop_ids, deleted });

// A route each way. The bridge lies only on the way there, the mill only on
// the way back, as with a one-way street.
const there = route(line3, [station, market, bridge, church]);
const back = route(line3, [church, mill, market, station]);

describe("the stops of a line", () => {
  it("are those of its route, in the order of the route", () => {
    expect(lineStops([there], line3)).toEqual([station, market, bridge, church]);
  });

  it("are each stop of its routes once, in the order of the first, with a stop only another route has between its neighbours there", () => {
    expect(lineStops([there, back], line3)).toEqual([station, market, mill, bridge, church]);
  });

  // The routes come in the order the screen of the routes shows them, so
  // that the list does not jump when a route is changed.
  it("follow the first route as the routes come, also when it runs the other way", () => {
    expect(lineStops([back, there], line3)).toEqual([church, bridge, mill, market, station]);
  });

  it("take a stop that a later route has before the first stop, or after the last, at that end", () => {
    const longer = route(line3, [depot, station, market, bridge, church, park]);

    expect(lineStops([there, longer], line3)).toEqual([depot, station, market, bridge, church, park]);
  });

  it("take a stop of a route that joins or leaves the line halfway right next to its neighbour", () => {
    expect(lineStops([there, route(line3, [depot, bridge, church])], line3)).toEqual([station, market, depot, bridge, church]);
    expect(lineStops([there, route(line3, [church, bridge, depot])], line3)).toEqual([station, market, depot, bridge, church]);
    expect(lineStops([there, route(line3, [station, market, depot])], line3)).toEqual([station, market, depot, bridge, church]);
  });

  // A ring can list its first stop only once, so both ways start there:
  // the way a route runs is told by most of its steps, not by its ends.
  it("read a ring route that runs the other way backwards, and one that starts elsewhere as it is", () => {
    const clockwise = route(line3, [station, market, church, park, mill]);

    expect(lineStops([clockwise, route(line3, [station, mill, park, bridge, church, market])], line3)).toEqual([station, market, church, bridge, park, mill]);
    expect(lineStops([clockwise, route(line3, [church, park, mill, depot, station, market])], line3)).toEqual([station, market, church, park, mill, depot]);
  });

  it("take the stops of a route that shares none with the routes before it after theirs", () => {
    expect(lineStops([there, route(line3, [park, depot])], line3)).toEqual([station, market, bridge, church, park, depot]);
  });

  it("are only those of live routes of the line", () => {
    const wiped = route(line3, [park, station], true);
    const other = route(line7, [depot, station]);

    expect(lineStops([wiped, other, there], line3)).toEqual([station, market, bridge, church]);
    expect(lineStops([wiped, other], line3)).toEqual([]);
  });
});

describe("the stops ahead of a stop where a ride boards", () => {
  it("are the stops after it on each route that has it, under the stop the route ends at", () => {
    expect(stopsAhead([there, back], line3, market)).toEqual([
      { towards: church, stop_ids: [bridge, church] },
      { towards: station, stop_ids: [station] },
    ]);
  });

  it("leave out a route on which the stop is the last, while another goes on from it", () => {
    expect(stopsAhead([there, back], line3, church)).toEqual([{ towards: station, stop_ids: [mill, market, station] }]);
  });

  // Only one direction typed in: the way back is a ride all the same, and
  // routeFor counts the route that runs the other way as its way back.
  it("are the stops before it, the way back, when it is the last stop of every route it is on", () => {
    expect(stopsAhead([there], line3, church)).toEqual([{ towards: station, stop_ids: [bridge, market, station] }]);
  });

  it("are one group for routes that end at one stop, with a stop only the second has next to its neighbour", () => {
    const branch = route(line3, [park, market, mill, church]);

    expect(stopsAhead([there, branch], line3, market)).toEqual([{ towards: church, stop_ids: [bridge, mill, church] }]);
  });

  it("are none for a stop that no live route of the line has, nor for a route of that one stop", () => {
    expect(stopsAhead([there, back], line3, park)).toEqual([]);
    expect(stopsAhead([route(line3, [park, station], true), route(line7, [park, station])], line3, park)).toEqual([]);
    expect(stopsAhead([route(line3, [park])], line3, park)).toEqual([]);
  });
});

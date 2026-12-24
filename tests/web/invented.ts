// Invented lines, stops and rides for the tests of the screens, in vitest and
// in the real browsers of Playwright alike. Nothing here is a real ride.
import { type Line, type Ride, type Route, type Segment, type Stop, stopPair } from "@turfer/core";
import { playedId } from "./played-api.ts";

// The day the tests of the rides run on, in Brussels.
export const today = "2026-12-21";

export const lineOf = (n: number, public_number: string, mode: Line["mode"] = "bus"): Line => ({
  id: playedId(10 + n),
  public_number,
  mode,
  version: n,
  deleted: false,
});
export const stopOf = (n: number, name: string, municipality: string | null = null): Stop => ({
  id: playedId(20 + n),
  name,
  municipality,
  version: 10 + n,
  deleted: false,
});

export const lines = { three: lineOf(1, "3"), seventy: lineOf(2, "70a", "tram") };
export const stops = { station: stopOf(1, "Teststad Station"), market: stopOf(2, "Teststad Markt"), church: stopOf(3, "Voorbeeldgem Kerk") };

export const rideOf = (n: number, values: Partial<Ride> = {}): Ride => ({
  id: playedId(100 + n),
  service_date: today,
  line_id: lines.three.id,
  route_id: null,
  from_stop_id: stops.station.id,
  to_stop_id: stops.market.id,
  planned_departure: "07:42",
  planned_arrival: "07:51",
  departure_delay_min: null,
  arrival_delay_min: null,
  distance_m: 2100,
  distance_source: "manual",
  detour: false,
  vehicle_number: null,
  wallet_item_id: null,
  note: null,
  note_unreadable: false,
  version: 100 + n,
  deleted: false,
  ...values,
});

export const network = { lines: Object.values(lines), stops: Object.values(stops) };

// A route of one's own, and the segment between two stops.
export const routeOf = (n: number, line_id: string, stop_ids: string[], values: Partial<Route> = {}): Route => ({
  id: playedId(300 + n),
  line_id,
  stop_ids,
  version: 300 + n,
  deleted: false,
  ...values,
});
export const segmentOf = (a: string, b: string, distance_m: number | null, duration_s: number | null, version = 400): Segment => {
  const [stop_a_id, stop_b_id] = stopPair(a, b);
  return { stop_a_id, stop_b_id, distance_m, duration_s, version, deleted: false };
};

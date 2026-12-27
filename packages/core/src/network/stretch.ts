// What a ride form may fill in by itself, from what the Turfer typed before:
// the sum of the segments of a route between two stops, or the distance of
// an earlier ride between the same two stops. Never an estimate: where a
// segment is missing there is no sum.
import { segmentsOnRoute, stopPair } from "./segments.ts";

export interface StretchRoute {
  line_id: string;
  stop_ids: readonly string[];
  deleted: boolean;
}

export interface StretchSegment {
  stop_a_id: string;
  stop_b_id: string;
  distance_m: number | null;
  duration_s: number | null;
  deleted: boolean;
}

export interface Trip {
  line_id: string;
  from_stop_id: string;
  to_stop_id: string;
}

export interface Stretch {
  // The pairs of neighbouring stops the ride passes.
  parts: number;
  // Metres and seconds; null while a pair on the way has none.
  distance_m: number | null;
  duration_s: number | null;
  // The pairs that still miss one, in the order of the ride.
  withoutDistance: [string, string][];
  withoutDuration: [string, string][];
}

// The stops a ride passes along a route, from where it starts to where it
// ends, whichever way the route was typed in.
const along = (route: StretchRoute, trip: Trip): string[] => {
  const from = route.stop_ids.indexOf(trip.from_stop_id);
  const to = route.stop_ids.indexOf(trip.to_stop_id);
  return from < to ? route.stop_ids.slice(from, to + 1) : route.stop_ids.slice(to, from + 1).reverse();
};

// The live routes of the line of a ride that have both its stops.
const withBoth = <R extends StretchRoute>(routes: readonly R[], trip: Trip): R[] =>
  trip.from_stop_id === trip.to_stop_id
    ? []
    : routes.filter(
        (route) =>
          !route.deleted && route.line_id === trip.line_id && route.stop_ids.includes(trip.from_stop_id) && route.stop_ids.includes(trip.to_stop_id),
      );

// The route a ride took: one of its line that has both its stops. A line may
// have several. First count those that run the way the ride went, its first
// stop before its last: the Turfer typed the stops of a route in the order
// the bus or tram passes them, so the way back is no rival, also where it
// runs along other stops, as through a one-way street. Only without such a
// route does one that runs the other way count, as the way back of the ride.
// When the routes that count go different ways between the two stops, nobody
// knows which one the ride took, and there is no route.
export function routeFor<R extends StretchRoute>(routes: readonly R[], trip: Trip): R | undefined {
  const fitting = withBoth(routes, trip);
  const ahead = fitting.filter((route) => route.stop_ids.indexOf(trip.from_stop_id) < route.stop_ids.indexOf(trip.to_stop_id));
  const counting = ahead.length > 0 ? ahead : fitting;
  if (new Set(counting.map((route) => along(route, trip).join(" "))).size !== 1) return undefined;
  return counting[0];
}

// Whether the line has routes with both stops of a ride, and none that is
// surely the one it took: then the form says why it fills nothing in.
export function routeInDoubt(routes: readonly StretchRoute[], trip: Trip): boolean {
  return withBoth(routes, trip).length > 0 && routeFor(routes, trip) === undefined;
}

// The ride along that route: the sum of its segments. Null when the line has
// no route with both stops, or none that is surely the one it took.
export function routeStretch(routes: readonly StretchRoute[], segments: readonly StretchSegment[], trip: Trip): Stretch | null {
  const route = routeFor(routes, trip);
  return route ? stretchAlong(along(route, trip), segments) : null;
}

// Stops in order, as a ride passes them or as a whole route has them: the sum
// of their segments, and the pairs that still miss one.
export function stretchAlong(stopIds: readonly string[], segments: readonly StretchSegment[]): Stretch {
  const parts = segmentsOnRoute(stopIds, segments);
  const missing = (value: "distance_m" | "duration_s") =>
    parts.filter((part) => (part.segment?.[value] ?? null) === null).map((part): [string, string] => [part.from_stop_id, part.to_stop_id]);
  const sum = (value: "distance_m" | "duration_s") => parts.reduce((total, part) => total + (part.segment?.[value] ?? 0), 0);
  const withoutDistance = missing("distance_m");
  const withoutDuration = missing("duration_s");
  return {
    parts: parts.length,
    distance_m: withoutDistance.length > 0 ? null : sum("distance_m"),
    duration_s: withoutDuration.length > 0 ? null : sum("duration_s"),
    withoutDistance,
    withoutDuration,
  };
}

export interface EarlierRide extends Trip {
  id: string;
  service_date: string;
  planned_departure: string | null;
  distance_m: number | null;
  detour: boolean;
  deleted: boolean;
  version: number;
}

export interface EarlierOptions {
  // The ride that asks, when it exists already: it is no source for itself.
  exceptId?: string | undefined;
  // The day and the departure of the ride that asks. A ride that came later
  // was not typed before it, so it is no source. Without a departure time
  // the whole day counts.
  before?: { service_date: string; planned_departure: string | null } | undefined;
}

// The distance of an earlier ride between the same two stops, in either
// direction: first one on the same line, then the latest. A detour is longer
// than the way itself, so its distance is never used again.
export function earlierDistance(rides: readonly EarlierRide[], trip: Trip, { exceptId, before }: EarlierOptions = {}): number | null {
  const pair = stopPair(trip.from_stop_id, trip.to_stop_id).join(" ");
  const later = (ride: EarlierRide) =>
    before !== undefined &&
    (ride.service_date > before.service_date ||
      (ride.service_date === before.service_date &&
        before.planned_departure !== null &&
        ride.planned_departure !== null &&
        ride.planned_departure > before.planned_departure));
  const fitting = rides.filter(
    (ride) =>
      ride.id !== exceptId &&
      !later(ride) &&
      !ride.deleted &&
      !ride.detour &&
      ride.distance_m !== null &&
      stopPair(ride.from_stop_id, ride.to_stop_id).join(" ") === pair,
  );
  const when = (ride: EarlierRide) => `${ride.service_date} ${ride.planned_departure ?? ""}`;
  const best = fitting.sort(
    (a, b) =>
      Number(b.line_id === trip.line_id) - Number(a.line_id === trip.line_id) || when(b).localeCompare(when(a)) || b.version - a.version,
  )[0];
  return best?.distance_m ?? null;
}

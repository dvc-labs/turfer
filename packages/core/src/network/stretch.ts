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

// The first route of the line of a ride that has both its stops. A ride on
// it can go either way along it.
export function routeFor<R extends StretchRoute>(routes: readonly R[], trip: Trip): R | undefined {
  if (trip.from_stop_id === trip.to_stop_id) return undefined;
  return routes.find(
    (route) =>
      !route.deleted && route.line_id === trip.line_id && route.stop_ids.includes(trip.from_stop_id) && route.stop_ids.includes(trip.to_stop_id),
  );
}

// The ride along that route: the sum of its segments. Null when the line has
// no route with both stops.
export function routeStretch(routes: readonly StretchRoute[], segments: readonly StretchSegment[], trip: Trip): Stretch | null {
  const route = routeFor(routes, trip);
  if (!route) return null;
  const from = route.stop_ids.indexOf(trip.from_stop_id);
  const to = route.stop_ids.indexOf(trip.to_stop_id);
  const along = from < to ? route.stop_ids.slice(from, to + 1) : route.stop_ids.slice(to, from + 1).reverse();
  const parts = segmentsOnRoute(along, segments);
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

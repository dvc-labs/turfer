// Finding a stop by part of its name, and the lines that stop there, as the
// screen of the stops shows them. Only the Turfer's own routes and rides
// count, no data from elsewhere: Turfer is no planner.
import { type StopName, nameKey } from "./stops.ts";

// The stops whose name holds what is typed, compared as nameKey compares
// names: first the stop named so, then those whose name starts with it, then
// those with a word that starts with it, then any other name that holds it,
// and last a stop found by its municipality alone. Within each, by name.
// Nothing typed, or punctuation alone, finds nothing.
export function findStops<S extends StopName>(stops: readonly S[], typed: string, byName: (a: S, b: S) => number): S[] {
  const key = nameKey(typed);
  if (key === "") return [];
  const rank = (stop: S): number | null => {
    const name = nameKey(stop.name);
    if (name === key) return 0;
    if (name.startsWith(key)) return 1;
    if (` ${name}`.includes(` ${key}`)) return 2;
    if (name.includes(key)) return 3;
    return nameKey(stop.municipality ?? "").includes(key) ? 4 : null;
  };
  return stops
    .flatMap((stop) => {
      const at = rank(stop);
      return at === null ? [] : [{ stop, at }];
    })
    .sort((a, b) => a.at - b.at || byName(a.stop, b.stop))
    .map(({ stop }) => stop);
}

interface LineRoute {
  line_id: string;
  stop_ids: readonly string[];
  deleted: boolean;
}

interface LineRide {
  line_id: string;
  from_stop_id: string;
  to_stop_id: string;
  deleted: boolean;
}

// Per stop, the lines that stop there: those of the live routes that have
// it, and of the live rides from or to it, each once.
export function linesAtStops(routes: readonly LineRoute[], rides: readonly LineRide[]): Map<string, Set<string>> {
  const lines = new Map<string, Set<string>>();
  const add = (stopId: string, lineId: string) => lines.set(stopId, (lines.get(stopId) ?? new Set()).add(lineId));
  for (const route of routes) if (!route.deleted) for (const stopId of route.stop_ids) add(stopId, route.line_id);
  for (const ride of rides) {
    if (ride.deleted) continue;
    add(ride.from_stop_id, ride.line_id);
    add(ride.to_stop_id, ride.line_id);
  }
  return lines;
}

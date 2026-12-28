// Which stops the lists of a ride form offer once its line is known: the
// stops of the routes of that line, in the order a bus or tram passes them,
// and from the stop where a ride boards, the stops after it in each
// direction. Only what to offer first: another stop can always be typed, for
// a detour or a stop that is new, and nothing here is ever filled in.
import type { StretchRoute } from "./stretch.ts";

const liveOf = (routes: readonly StretchRoute[], lineId: string) => routes.filter((route) => !route.deleted && route.line_id === lineId);

// Lays stops in order into the order so far, each next to its neighbour: a
// stop that is in it already stays where it is, one that is not comes right
// after the stop before it, and one before the first stop it shares comes
// right before that stop. Stops that run the other way are read backwards
// first, as a route back is: the way they run is what most steps between
// the stops they share say, not their ends, for a ring can list its first
// stop only once, so both ways of it start there. Stops that share none come
// after all the others.
function layInto(order: string[], stopIds: readonly string[]): void {
  const shared = stopIds.map((stopId) => order.indexOf(stopId)).filter((at) => at >= 0);
  const steps = shared.slice(1).map((at, index) => Math.sign(at - (shared[index] ?? at)));
  const backwards = steps.filter((step) => step < 0).length > steps.filter((step) => step > 0).length;
  const reading = backwards ? [...stopIds].reverse() : stopIds;
  const firstShared = reading.find((stopId) => order.includes(stopId));
  let at = firstShared === undefined ? order.length - 1 : order.indexOf(firstShared) - 1;
  for (const stopId of reading) {
    const known = order.indexOf(stopId);
    if (known >= 0) at = known;
    else order.splice(++at, 0, stopId);
  }
}

// Each stop of the live routes of a line once, in the order of the first
// route; a stop that only a later route has stands between its neighbours
// on that route. The routes come in the order the screen shows them (on the
// screen of the routes, by the name of their first stop), so the list does
// not jump when a route is changed.
export function lineStops(routes: readonly StretchRoute[], lineId: string): string[] {
  const order: string[] = [];
  for (const route of liveOf(routes, lineId)) layInto(order, route.stop_ids);
  return order;
}

export interface StopsAhead {
  // The stop the direction ends at, which names it: "Richting …".
  towards: string;
  stop_ids: string[];
}

// Where a ride from a stop can go on the routes of its line: per route that
// has the stop, the stops after it, as the Turfer typed the stops of a route
// in the order the bus or tram passes them. Routes that end at one stop are
// one direction. When the stop is the last of every route it is on, the
// stops before it, the way back, as routeFor counts a route that runs the
// other way when none runs the way of the ride. Empty when no live route of
// the line has the stop.
export function stopsAhead(routes: readonly StretchRoute[], lineId: string, fromStopId: string): StopsAhead[] {
  const onIt = liveOf(routes, lineId).filter((route) => route.stop_ids.includes(fromStopId));
  const after = onIt.map((route) => route.stop_ids.slice(route.stop_ids.indexOf(fromStopId) + 1));
  const ways = after.some((stopIds) => stopIds.length > 0) ? after : onIt.map((route) => route.stop_ids.slice(0, route.stop_ids.indexOf(fromStopId)).reverse());
  const ahead: StopsAhead[] = [];
  for (const stopIds of ways) {
    const towards = stopIds[stopIds.length - 1];
    if (towards === undefined) continue;
    const same = ahead.find((direction) => direction.towards === towards);
    if (same) layInto(same.stop_ids, stopIds);
    else ahead.push({ towards, stop_ids: [...stopIds] });
  }
  return ahead;
}

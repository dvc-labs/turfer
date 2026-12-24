// A segment is one pair of neighbouring stops. It belongs to the pair, not to
// a line or a route: every route that passes both stops one after the other,
// in either direction, has the very same segment.

// The two stops of a segment in the one order it is kept in: the smaller id
// first, as Postgres compares them.
export function stopPair(a: string, b: string): [string, string] {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return x < y ? [x, y] : [y, x];
}

// One text for a pair of stops, the same in either order: to find a segment
// by its two stops.
export const pairKey = (a: string, b: string) => stopPair(a, b).join(" ");

export interface StopPair {
  stop_a_id: string;
  stop_b_id: string;
  deleted: boolean;
}

export interface RoutePart<S> {
  from_stop_id: string;
  to_stop_id: string;
  // Null while nobody typed a distance or a duration for this pair.
  segment: S | null;
}

// Lays the segments along a route: one part per two neighbouring stops, in
// the order of the route.
export function segmentsOnRoute<S extends StopPair>(stopIds: readonly string[], segments: readonly S[]): RoutePart<S>[] {
  const byPair = new Map(segments.filter((s) => !s.deleted).map((s) => [pairKey(s.stop_a_id, s.stop_b_id), s]));
  return stopIds.slice(1).map((to, i) => {
    const from = stopIds[i]!;
    return { from_stop_id: from, to_stop_id: to, segment: byPair.get(pairKey(from, to)) ?? null };
  });
}

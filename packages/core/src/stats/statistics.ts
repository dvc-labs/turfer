// Statistics and records over a list of rides, counted as the artefact's
// statistics screen counts them. Every boarding is a ride: nothing here
// merges two boardings, not even a transfer within the hour. The caller
// chooses the rides, such as those of one pass, and leaves out deleted ones.
// Figures come back exact; the screen rounds them.
import type { Mode } from "../schemas/line.ts";
import type { Ride } from "../schemas/ride.ts";
import { mainDelay, travelMinutes } from "./travel-time.ts";

export type StatRide = Pick<
  Ride,
  | "id"
  | "service_date"
  | "line_id"
  | "from_stop_id"
  | "to_stop_id"
  | "planned_departure"
  | "planned_arrival"
  | "departure_delay_min"
  | "arrival_delay_min"
  | "distance_m"
>;

export interface LineCount {
  lineId: string;
  rides: number;
  // Rides with a known delay, and how many of those were late.
  delayKnown: number;
  late: number;
}

export interface RideStatistics {
  rides: number;
  // Over the rides with a travel time: both planned times, and no delays
  // that put the arrival before the departure (travelMinutes).
  time: { rides: number; minutes: number; averageMinutes: number | null };
  // Over the rides with a distance.
  distance: { rides: number; meters: number; averageMeters: number | null };
  // Over the rides with both, and longer than zero minutes.
  speed: { minutes: number; meters: number; kmPerHour: number | null };
  longest: { rideId: string; minutes: number } | null;
  farthest: { rideId: string; meters: number } | null;
  delay: {
    known: number;
    // Late is more than zero minutes. Early and zero are on time.
    late: number;
    onTime: number;
    onTimeShare: number | null;
    // Only the minutes of late rides add up.
    lateMinutes: number;
    averageLateMinutes: number | null;
    averageDelayMinutes: number | null;
    worst: { rideId: string; minutes: number } | null;
  };
  // Most rides first.
  lines: LineCount[];
  // A stop counts at both ends of a ride. Most visits first.
  stops: { stopId: string; visits: number }[];
  // In order of the days.
  days: { day: string; rides: number }[];
}

// Turfer reads rides by day, departure and id, so that the same rides give
// the same answer in any order. On a tie the first one wins: the longest ride
// taken first, the line taken first, the stop seen first.
const key = (ride: StatRide) => `${ride.service_date} ${ride.planned_departure ?? ""} ${ride.id}`;
const chronological = (rides: readonly StatRide[]) =>
  [...rides].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));

const average = (total: number, count: number) => (count > 0 ? total / count : null);

// Most first; the sort is stable, so a tie keeps the order of first sight.
const byCount = <T>(counts: Map<string, T>, count: (value: T) => number) =>
  [...counts.values()].sort((a, b) => count(b) - count(a));

export function rideStatistics(rides: readonly StatRide[]): RideStatistics {
  let timed = 0;
  let minutes = 0;
  let measured = 0;
  let meters = 0;
  let speedMinutes = 0;
  let speedMeters = 0;
  let longest: RideStatistics["longest"] = null;
  let farthest: RideStatistics["farthest"] = null;
  let known = 0;
  let late = 0;
  let lateMinutes = 0;
  let worst: RideStatistics["delay"]["worst"] = null;
  const lines = new Map<string, LineCount>();
  const stops = new Map<string, { stopId: string; visits: number }>();
  const days = new Map<string, number>();

  for (const ride of chronological(rides)) {
    const time = travelMinutes(ride);
    if (time !== null) {
      timed++;
      minutes += time;
      if (longest === null || time > longest.minutes) longest = { rideId: ride.id, minutes: time };
    }
    const distance = ride.distance_m;
    if (distance !== null) {
      measured++;
      meters += distance;
      if (farthest === null || distance > farthest.meters) farthest = { rideId: ride.id, meters: distance };
    }
    if (time !== null && distance !== null && time > 0) {
      speedMinutes += time;
      speedMeters += distance;
    }

    let line = lines.get(ride.line_id);
    if (!line) lines.set(ride.line_id, (line = { lineId: ride.line_id, rides: 0, delayKnown: 0, late: 0 }));
    line.rides++;
    for (const stopId of [ride.from_stop_id, ride.to_stop_id]) {
      const stop = stops.get(stopId) ?? { stopId, visits: 0 };
      stop.visits++;
      stops.set(stopId, stop);
    }

    const delay = mainDelay(ride);
    if (delay !== null) {
      known++;
      line.delayKnown++;
      if (delay > 0) {
        late++;
        line.late++;
        lateMinutes += delay;
        if (worst === null || delay > worst.minutes) worst = { rideId: ride.id, minutes: delay };
      }
    }
    days.set(ride.service_date, (days.get(ride.service_date) ?? 0) + 1);
  }

  return {
    rides: rides.length,
    time: { rides: timed, minutes, averageMinutes: average(minutes, timed) },
    distance: { rides: measured, meters, averageMeters: average(meters, measured) },
    speed: {
      minutes: speedMinutes,
      meters: speedMeters,
      kmPerHour: speedMinutes > 0 ? speedMeters / 1000 / (speedMinutes / 60) : null,
    },
    longest,
    farthest,
    delay: {
      known,
      late,
      onTime: known - late,
      onTimeShare: average(known - late, known),
      lateMinutes,
      averageLateMinutes: average(lateMinutes, late),
      averageDelayMinutes: average(lateMinutes, known),
      worst,
    },
    lines: byCount(lines, (line) => line.rides),
    stops: byCount(stops, (stop) => stop.visits),
    // The rides came in order of the days.
    days: [...days].map(([day, count]) => ({ day, rides: count })),
  };
}

// The rides by bus and by tram, by the mode of their line: every line is one
// of the two from the moment it is made. A ride whose line the caller no
// longer knows counts for neither.
export function ridesByMode(stats: RideStatistics, modeOf: (lineId: string) => Mode | undefined): Record<Mode, number> {
  const counts: Record<Mode, number> = { bus: 0, tram: 0 };
  for (const line of stats.lines) {
    const mode = modeOf(line.lineId);
    if (mode !== undefined) counts[mode] += line.rides;
  }
  return counts;
}

// The lines with a known delay, the one late most often first. On a tie the
// line with more known delays, then the order of the lines.
export function punctuality(stats: RideStatistics): LineCount[] {
  return stats.lines
    .filter((line) => line.delayKnown > 0)
    .sort((a, b) => b.late / b.delayKnown - a.late / a.delayKnown || b.delayKnown - a.delayKnown);
}

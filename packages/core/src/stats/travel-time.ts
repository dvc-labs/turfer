// The travel time and the delay of one ride. A ride keeps its day, its
// planned times and its delays as on the clock in Brussels; only arithmetic
// on them needs the time zone, and it happens here, in one place.
import type { Ride } from "../schemas/ride.ts";

const timeZone = "Europe/Brussels";

// The minutes a time can be off by, its delay being rounded to whole minutes.
const rounding = 1;

export type TimedRide = Pick<
  Ride,
  "service_date" | "planned_departure" | "planned_arrival" | "departure_delay_min" | "arrival_delay_min"
>;

// Minutes from departure to arrival. With both delays known, from the real
// departure to the real arrival; otherwise from the planned times. A planned
// arrival earlier on the clock than the planned departure is on the next day.
// A delay keeps the day it adds: Turfer takes delays up to a whole day. The
// two nights a year the clocks change count real minutes, where the artefact
// counted the minutes on the wall.
//
// Null when it is unknown: without both planned times, and when the delays
// put the real arrival before the real departure. Such a ride cannot be. The
// artefact moved its arrival to the next day, so an arrival two minutes before
// the departure made a ride of 23 h 58 min, the longest in the statistics.
//
// One minute before is no such ride. Between two stops a ride can take less
// than a minute, and each delay is rounded to whole minutes: left one minute
// late at 23:30 and arrived on time at 23:30 can be one ride of 59 seconds.
// That counts as the same minute, 0.
export function travelMinutes(ride: TimedRide): number | null {
  const timed = between(ride);
  if (timed === null || timed.minutes < -rounding) return null;
  return Math.max(0, timed.minutes);
}

// Whether the delays put the real arrival before the real departure, by more
// than their rounding: the form says so, where it would show the travel time.
export function arrivesBeforeDeparture(ride: TimedRide): boolean {
  const timed = between(ride);
  return timed !== null && timed.real && timed.minutes < -rounding;
}

// The minutes from the departure to the arrival in Brussels, below zero when
// the arrival comes first; real when both delays are known. The planned times
// are on the wall, so they take the time zone first; a delay is minutes that
// pass, so it is added after. Added on the wall, a delay over the night the
// clocks change was an hour off: 90 minutes after 01:50 became 03:20 where the
// clock showed 04:20.
function between(ride: TimedRide) {
  if (ride.planned_departure === null || ride.planned_arrival === null) return null;
  const real = ride.departure_delay_min !== null && ride.arrival_delay_min !== null;
  const plannedDeparture = Temporal.PlainDate.from(ride.service_date).toPlainDateTime(
    Temporal.PlainTime.from(ride.planned_departure),
  );
  let plannedArrival = plannedDeparture.toPlainDate().toPlainDateTime(Temporal.PlainTime.from(ride.planned_arrival));
  if (Temporal.PlainDateTime.compare(plannedArrival, plannedDeparture) < 0) {
    plannedArrival = plannedArrival.add({ days: 1 });
  }
  const delay = (minutes: number | null) => ({ minutes: real ? (minutes ?? 0) : 0 });
  const departure = plannedDeparture.toZonedDateTime(timeZone).add(delay(ride.departure_delay_min));
  const arrival = plannedArrival.toZonedDateTime(timeZone).add(delay(ride.arrival_delay_min));
  return { real, minutes: departure.until(arrival).total("minutes") };
}

// The delay of a ride for the statistics: the one at arrival, which has
// gathered everything on the way, else the one at departure. Empty is
// unknown, never on time.
export function mainDelay(ride: Pick<Ride, "departure_delay_min" | "arrival_delay_min">): number | null {
  return ride.arrival_delay_min ?? ride.departure_delay_min;
}

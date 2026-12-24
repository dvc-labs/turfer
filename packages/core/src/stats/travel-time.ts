// The travel time and the delay of one ride. A ride keeps its day, its
// planned times and its delays as on the clock in Brussels; only arithmetic
// on them needs the time zone, and it happens here, in one place.
import type { Ride } from "../schemas/ride.ts";

const timeZone = "Europe/Brussels";

export type TimedRide = Pick<
  Ride,
  "service_date" | "planned_departure" | "planned_arrival" | "departure_delay_min" | "arrival_delay_min"
>;

// Minutes from departure to arrival. With both delays known, from the real
// departure to the real arrival; otherwise from the planned times. A planned
// arrival earlier on the clock than the planned departure is on the next day.
// A delay keeps the day it adds: Turfer takes delays up to a whole day. A real
// arrival still before the real departure is on the next day, as in the
// artefact. The two nights a year the clocks change count real minutes, where
// the artefact counted the minutes on the wall.
//
// The planned times are on the wall, so they take the time zone first; a
// delay is minutes that pass, so it is added after. Added on the wall, a
// delay over the night the clocks change was an hour off: 90 minutes after
// 01:50 became 03:20 where the clock showed 04:20.
export function travelMinutes(ride: TimedRide): number | null {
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
  let arrival = plannedArrival.toZonedDateTime(timeZone).add(delay(ride.arrival_delay_min));
  // Compared by the minutes that pass; a day added is a day on the wall.
  while (Temporal.ZonedDateTime.compare(arrival, departure) < 0) arrival = arrival.add({ days: 1 });
  return departure.until(arrival).total("minutes");
}

// The delay of a ride for the statistics: the one at arrival, which has
// gathered everything on the way, else the one at departure. Empty is
// unknown, never on time.
export function mainDelay(ride: Pick<Ride, "departure_delay_min" | "arrival_delay_min">): number | null {
  return ride.arrival_delay_min ?? ride.departure_delay_min;
}

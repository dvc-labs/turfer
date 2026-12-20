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
// departure to the real arrival; otherwise from the planned times. An arrival
// earlier on the clock than the departure is on the next day, as in the
// artefact. The two nights a year the clocks change count real minutes, where
// the artefact counted the minutes on the wall.
export function travelMinutes(ride: TimedRide): number | null {
  if (ride.planned_departure === null || ride.planned_arrival === null) return null;
  const real = ride.departure_delay_min !== null && ride.arrival_delay_min !== null;
  const departure = Temporal.PlainDate.from(ride.service_date)
    .toPlainDateTime(Temporal.PlainTime.from(ride.planned_departure))
    .add({ minutes: real ? (ride.departure_delay_min ?? 0) : 0 });
  const arrivalTime = Temporal.PlainTime.from(ride.planned_arrival).add({
    minutes: real ? (ride.arrival_delay_min ?? 0) : 0,
  });
  let arrival = departure.toPlainDate().toPlainDateTime(arrivalTime);
  if (Temporal.PlainDateTime.compare(arrival, departure) < 0) arrival = arrival.add({ days: 1 });
  return departure.toZonedDateTime(timeZone).until(arrival.toZonedDateTime(timeZone)).total("minutes");
}

// The delay of a ride for the statistics: the one at arrival, which has
// gathered everything on the way, else the one at departure. Empty is
// unknown, never on time.
export function mainDelay(ride: Pick<Ride, "departure_delay_min" | "arrival_delay_min">): number | null {
  return ride.arrival_delay_min ?? ride.departure_delay_min;
}

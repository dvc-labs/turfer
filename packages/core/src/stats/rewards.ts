// Whether a reward is earned: its rule type, with its parameters, over the
// rides of the account and the progress of its passes. Every boarding is a
// ride; a transfer only earns the reward for it, and both of its rides count.
// Read from the artefact's badges; there the rules held for one pass period,
// in Turfer they hold for the account, and the milestones for any pass.
import type { RewardRule } from "../schemas/reward.ts";
import type { Ride } from "../schemas/ride.ts";
import type { Payback } from "./payback.ts";
import { travelMinutes } from "./travel-time.ts";

const timeZone = "Europe/Brussels";

export type RewardRide = Pick<
  Ride,
  | "id"
  | "service_date"
  | "line_id"
  | "planned_departure"
  | "planned_arrival"
  | "departure_delay_min"
  | "arrival_delay_min"
>;

export interface RewardFacts {
  // The rides of the account that still exist.
  rides: readonly RewardRide[];
  // The payback of each pass in the wallet.
  passes: readonly Pick<Payback, "rides" | "minimum" | "breakEven" | "breakEvenSingle" | "singleShown">[];
}

// The moment of a boarding, in real minutes: the planned departure with its
// delay when that is known, since a transfer is about when someone boarded.
// The delay is added after the time zone, so a delay over the night the
// clocks change counts the minutes that passed, not those on the wall.
const boarding = (ride: RewardRide): number | null =>
  ride.planned_departure === null
    ? null
    : Temporal.PlainDate.from(ride.service_date)
        .toPlainDateTime(Temporal.PlainTime.from(ride.planned_departure))
        .toZonedDateTime(timeZone)
        .add({ minutes: ride.departure_delay_min ?? 0 }).epochMilliseconds / 60_000;

function transferWithin(rides: readonly RewardRide[], minutes: number): boolean {
  const moments = rides
    .map(boarding)
    .filter((moment) => moment !== null)
    .sort((a, b) => a - b);
  return moments.some((moment, at) => at > 0 && moment - (moments[at - 1] ?? moment) <= minutes);
}

function mostOnOneDay(rides: readonly RewardRide[]): number {
  const days = new Map<string, number>();
  for (const ride of rides) days.set(ride.service_date, (days.get(ride.service_date) ?? 0) + 1);
  return Math.max(0, ...days.values());
}

export function rewardEarned(rule: RewardRule, { rides, passes }: RewardFacts): boolean {
  switch (rule.type) {
    case "ride_count":
      return rides.length >= rule.rides;
    case "distinct_lines":
      return new Set(rides.map((ride) => ride.line_id)).size >= rule.lines;
    case "rides_one_day":
      return mostOnOneDay(rides) >= rule.rides;
    case "weekend_ride":
      return rides.some((ride) => Temporal.PlainDate.from(ride.service_date).dayOfWeek >= 6);
    case "ride_minutes":
      return rides.some((ride) => (travelMinutes(ride) ?? 0) >= rule.minutes);
    case "transfer":
      return transferWithin(rides, rule.within_minutes);
    case "pass_milestone":
      return passes.some((pass) => {
        switch (rule.milestone) {
          case "minimum":
            return pass.rides >= pass.minimum;
          // Only when single tickets win before the ride card, as in the
          // artefact: otherwise it is no goal of its own.
          case "cheaper_than_single":
            return pass.singleShown && pass.breakEvenSingle !== null && pass.rides >= pass.breakEvenSingle;
          case "paid_back":
            return pass.breakEven !== null && pass.rides >= pass.breakEven;
          case "bonus":
            return pass.breakEven !== null && pass.rides > pass.breakEven;
        }
      });
  }
}

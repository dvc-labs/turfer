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
  // The payback of each pass in the wallet. A pass without the prices of
  // its days (priced false) has its rides and its goal, and no break-even.
  passes: readonly (Pick<Payback, "rides" | "minimum" | "breakEven" | "breakEvenSingle" | "singleShown"> & { priced?: boolean })[];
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

// The longest travel time of the rides, in minutes, from rides with both
// times, as the statistics count one.
const longestMinutes = (rides: readonly RewardRide[]): number => Math.max(0, ...rides.map((ride) => travelMinutes(ride) ?? 0));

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
      return longestMinutes(rides) >= rule.minutes;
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

// How far an account is towards a reward: what it has done and what the
// rule asks, in the unit of the rule (rides, lines, the rides of its best
// day, minutes of its longest ride, or one for a weekend ride and a
// transfer, which have no share). It is reached exactly when rewardEarned
// says the reward is earned. A milestone of a pass has no honest figure
// without a pass, or, but for the goal of the pass, without the prices of
// its days; nor where no pass can reach it, as single tickets that do not
// win before the ride card, or a free ride card, as long as every pass
// has its prices. Then it says what is missing, and never guesses.
export type RewardProgress = { done: number; needed: number } | { missing: "pass" | "tariff" | "no_goal" };

export function rewardProgress(rule: RewardRule, { rides, passes }: RewardFacts): RewardProgress {
  const one = (yes: boolean) => ({ done: yes ? 1 : 0, needed: 1 });
  switch (rule.type) {
    case "ride_count":
      return { done: rides.length, needed: rule.rides };
    case "distinct_lines":
      return { done: new Set(rides.map((ride) => ride.line_id)).size, needed: rule.lines };
    case "rides_one_day":
      return { done: mostOnOneDay(rides), needed: rule.rides };
    case "weekend_ride":
    case "transfer":
      return one(rewardEarned(rule, { rides, passes }));
    case "ride_minutes":
      return { done: longestMinutes(rides), needed: rule.minutes };
    case "pass_milestone": {
      if (passes.length === 0) return { missing: "pass" };
      const priced = passes.filter((pass) => pass.priced !== false);
      if (rule.milestone !== "minimum" && priced.length === 0) return { missing: "tariff" };
      const goals = (rule.milestone === "minimum" ? passes : priced).flatMap((pass) => {
        const needed = (() => {
          switch (rule.milestone) {
            case "minimum":
              return pass.minimum;
            case "cheaper_than_single":
              return pass.singleShown ? pass.breakEvenSingle : null;
            case "paid_back":
              return pass.breakEven;
            case "bonus":
              return pass.breakEven === null ? null : pass.breakEven + 1;
          }
        })();
        return needed === null ? [] : [{ done: pass.rides, needed }];
      });
      // The pass nearest to it.
      const nearest = goals.reduce<{ done: number; needed: number } | null>(
        (best, goal) => (best === null || goal.done / goal.needed > best.done / best.needed ? goal : best),
        null,
      );
      if (nearest !== null) return nearest;
      // A pass without prices may reach it once they are known: that is not
      // known yet, so it is no goal only when every pass has its prices.
      return priced.length < passes.length ? { missing: "tariff" } : { missing: "no_goal" };
    }
  }
}

// The order of a list of rewards: the earned first, then from the nearest
// to the farthest (as a share of what the rule asks), and last those
// without a figure; within each, as long as nothing tells them apart, the
// order of the rewards themselves.
export function inRewardOrder<T>(rewards: readonly T[], progressOf: (reward: T) => RewardProgress): T[] {
  const ranked = rewards.map((reward, at) => {
    const progress = progressOf(reward);
    const share = "done" in progress ? Math.min(1, progress.done / progress.needed) : null;
    return { reward, at, share, group: share === null ? 2 : share >= 1 ? 0 : 1 };
  });
  return ranked.sort((a, b) => a.group - b.group || (b.share ?? 0) - (a.share ?? 0) || a.at - b.at).map((one) => one.reward);
}

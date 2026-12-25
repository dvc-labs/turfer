// The rewards: each is data in the database, a condition of one rule type
// with its parameters. The code knows the rule types, never a reward. Every
// boarding is a ride: a transfer only earns Overstapper, and both of its
// rides count. Read from the artefact's renderBadges and its rideMin.
import { describe, expect, it } from "vitest";
import { type RewardRide, type RewardRule, RewardRule as Rule, Rewards, payback, rewardEarned, type PassTerms } from "@turfer/core";

let next = 0;
const ride = (values: Partial<RewardRide> = {}): RewardRide => ({
  id: `r${String(++next)}`,
  service_date: "2026-12-14",
  line_id: "line-3",
  planned_departure: "07:42",
  planned_arrival: "07:51",
  departure_delay_min: null,
  arrival_delay_min: null,
  ...values,
});
const earned = (rule: RewardRule, rides: RewardRide[], passes: ReturnType<typeof payback>[] = []) =>
  rewardEarned(rule, { rides, passes });

describe("the rule types", () => {
  it("count rides", () => {
    const five = { type: "ride_count", rides: 5 } as const;

    expect(earned({ type: "ride_count", rides: 1 }, [])).toBe(false);
    expect(earned({ type: "ride_count", rides: 1 }, [ride()])).toBe(true);
    expect(earned(five, Array.from({ length: 4 }, () => ride()))).toBe(false);
    expect(earned(five, Array.from({ length: 5 }, () => ride()))).toBe(true);
  });

  it("count different lines", () => {
    const two = { type: "distinct_lines", lines: 2 } as const;

    expect(earned(two, [ride(), ride()])).toBe(false);
    expect(earned(two, [ride(), ride({ line_id: "line-70a" })])).toBe(true);
  });

  it("count rides on one day", () => {
    const double = { type: "rides_one_day", rides: 2 } as const;

    expect(earned(double, [ride({ service_date: "2026-12-14" }), ride({ service_date: "2026-12-15" })])).toBe(false);
    expect(earned(double, [ride({ service_date: "2026-12-15" }), ride({ service_date: "2026-12-15", planned_departure: "17:10" })])).toBe(true);
  });

  // 19 and 20 December 2026 are a Saturday and a Sunday.
  it.each([
    ["2026-12-18", false],
    ["2026-12-19", true],
    ["2026-12-20", true],
    ["2026-12-21", false],
  ])("know a ride on %s as a weekend ride: %s", (day, weekend) => {
    expect(earned({ type: "weekend_ride" }, [ride({ service_date: day })])).toBe(weekend);
  });

  // The travel time as the statistics count it: real times when both delays
  // are known, planned ones otherwise, past midnight too.
  it("know a ride of so many minutes", () => {
    const long = { type: "ride_minutes", minutes: 30 } as const;

    expect(earned(long, [ride({ planned_departure: "07:42", planned_arrival: "08:11" })])).toBe(false);
    expect(earned(long, [ride({ planned_departure: "07:42", planned_arrival: "08:12" })])).toBe(true);
    expect(earned(long, [ride({ planned_departure: "23:50", planned_arrival: "00:20" })])).toBe(true);
    expect(earned(long, [ride({ planned_departure: "07:42", planned_arrival: "08:02", departure_delay_min: 0, arrival_delay_min: 10 })])).toBe(true);
    expect(earned(long, [ride({ planned_departure: null, planned_arrival: null })])).toBe(false);
    // Arrived before it left: no travel time, where the artefact counted
    // nearly a day and gave the reward.
    expect(earned(long, [ride({ planned_departure: "10:00", planned_arrival: "10:00", departure_delay_min: 2, arrival_delay_min: 0 })])).toBe(false);
  });

  // Boarding again within the hour of the boarding before: both rides count.
  it("know a transfer by the minutes between two boardings", () => {
    const transfer = { type: "transfer", within_minutes: 60 } as const;

    expect(earned(transfer, [ride({ planned_departure: "07:42" }), ride({ planned_departure: "08:43" })])).toBe(false);
    expect(earned(transfer, [ride({ planned_departure: "07:42" }), ride({ planned_departure: "08:42" })])).toBe(true);
    // In any order, and past midnight.
    expect(earned(transfer, [ride({ planned_departure: "08:30" }), ride({ planned_departure: "07:42" })])).toBe(true);
    expect(earned(transfer, [ride({ service_date: "2026-12-14", planned_departure: "23:40" }), ride({ service_date: "2026-12-15", planned_departure: "00:20" })])).toBe(true);
    // The real boarding: the planned departure with its delay, when known.
    expect(earned(transfer, [ride({ planned_departure: "07:00", departure_delay_min: 0 }), ride({ planned_departure: "07:50", departure_delay_min: 30 })])).toBe(false);
    expect(earned(transfer, [ride({ planned_departure: "07:00", departure_delay_min: 30 }), ride({ planned_departure: "08:10", departure_delay_min: 0 })])).toBe(true);
    // A delay over the night the clocks go forward counts real minutes: on
    // 28 March 2027, 01:50 with 90 minutes late boards at 04:20 summer time.
    expect(
      earned(transfer, [
        ride({ service_date: "2027-03-28", planned_departure: "01:50", departure_delay_min: 90 }),
        ride({ service_date: "2027-03-28", planned_departure: "04:30", departure_delay_min: 0 }),
      ]),
    ).toBe(true);
    // A ride without a departure is no boarding to measure from.
    expect(earned(transfer, [ride({ planned_departure: null }), ride({ planned_departure: "07:50" })])).toBe(false);
    expect(earned(transfer, [ride()])).toBe(false);
  });
});

describe("the milestones of a pass", () => {
  // A ride card of 8 at 1900 cents: break-even at the 12th ride, single
  // tickets of 290 cents at the 10th, the minimum at 8.
  const terms: PassTerms = {
    first_day: "2026-12-05",
    last_day: "2027-01-03",
    price_cents: 2750,
    ride_card_cents: 1900,
    ride_card_rides: 8,
    single_cents: 290,
    minimum_rides: 8,
  };
  const after = (count: number, pass = terms) =>
    payback(pass, Array.from({ length: count }, () => ({ service_date: "2026-12-10" })), "2026-12-20");
  const milestone = (name: "minimum" | "cheaper_than_single" | "paid_back" | "bonus") => ({ type: "pass_milestone", milestone: name }) as const;

  it.each([
    ["minimum", 7, 8],
    ["cheaper_than_single", 9, 10],
    ["paid_back", 11, 12],
    ["bonus", 12, 13],
  ] as const)("reaches %s at the ride it names", (name, short, reached) => {
    expect(earned(milestone(name), [], [after(short)])).toBe(false);
    expect(earned(milestone(name), [], [after(reached)])).toBe(true);
  });

  // In the artefact the badge for single tickets is there only when single
  // tickets win before the ride card does.
  it("knows cheaper than single tickets only when single tickets are a goal of their own", () => {
    const dear = { ...terms, single_cents: 200 };

    expect(after(20, dear).singleShown).toBe(false);
    expect(earned(milestone("cheaper_than_single"), [], [after(20, dear)])).toBe(false);
  });

  it("takes any pass that reached it, and none without a pass", () => {
    expect(earned(milestone("paid_back"), [], [after(3), after(12)])).toBe(true);
    expect(earned(milestone("paid_back"), [], [])).toBe(false);
  });

  // A free ride card can never be beaten: no break-even, so no paid back.
  it("never pays back against a free ride card", () => {
    expect(earned(milestone("paid_back"), [], [after(40, { ...terms, ride_card_cents: 0 })])).toBe(false);
    expect(earned(milestone("bonus"), [], [after(40, { ...terms, ride_card_cents: 0 })])).toBe(false);
  });
});

describe("a rule as data", () => {
  it.each([
    { type: "ride_count", rides: 5 },
    { type: "distinct_lines", lines: 2 },
    { type: "rides_one_day", rides: 2 },
    { type: "weekend_ride" },
    { type: "ride_minutes", minutes: 30 },
    { type: "transfer", within_minutes: 60 },
    { type: "pass_milestone", milestone: "paid_back" },
  ])("reads %j", (rule) => {
    expect(Rule.parse(rule)).toEqual(rule);
  });

  it.each([
    { type: "streak", days: 7 },
    { type: "ride_count" },
    { type: "ride_count", rides: 0 },
    { type: "ride_count", rides: 5, extra: true },
    { type: "pass_milestone", milestone: "free" },
    { type: "transfer", within_minutes: 1.5 },
  ])("refuses %j", (rule) => {
    expect(Rule.safeParse(rule).success).toBe(false);
  });
});

// A client is older than the server it talks to once a page stays open.
describe("the rewards as a client reads them", () => {
  const reward = { id: "0190c8a0-0000-7000-8000-000000000070", code: "first_stop", name: { nl: "Eerste halte" }, explanation: null, sort_order: 1 };
  const read = (rule: unknown) => Rewards.safeParse([{ ...reward, rule }, { ...reward, rule: { type: "weekend_ride" } }]);

  it("leaves out a reward whose rule type this version does not know, and keeps the others", () => {
    const later = read({ type: "night_ride", after: "23:00" });

    expect(later.success && later.data.map((row) => row.rule)).toEqual([{ type: "weekend_ride" }]);
    expect(read({ type: "ride_count", rides: 5 }).data).toHaveLength(2);
  });

  it("refuses a rule of a known type that does not fit it, and any other field that does not fit", () => {
    expect(read({ type: "ride_count", rides: 0 }).success).toBe(false);
    expect(read({ type: "weekend_ride", extra: 1 }).success).toBe(false);
    expect(read("weekend_ride").success).toBe(false);
    expect(Rewards.safeParse([{ ...reward, code: "No Code", rule: { type: "night_ride" } }]).success).toBe(false);
  });
});

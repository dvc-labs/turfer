// The rewards: each is data in the database, a condition of one rule type
// with its parameters. The code knows the rule types, never a reward. Every
// boarding is a ride: a transfer only earns Overstapper, and both of its
// rides count. Read from the artefact's renderBadges and its rideMin.
import { describe, expect, it } from "vitest";
import { type PassTerms, type RewardRide, type RewardRule, RewardRule as Rule, Rewards, inRewardOrder, payback, rewardEarned, rewardProgress } from "@turfer/core";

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

// How far an account is towards a reward, from its rule and what the client
// has: what it has done and what the rule asks. A milestone of a pass has
// no honest figure without a pass, or without the prices of its days.
describe("how far a reward is", () => {
  const terms: PassTerms = {
    first_day: "2026-12-05",
    last_day: "2027-01-03",
    price_cents: 2750,
    ride_card_cents: 1900,
    ride_card_rides: 8,
    single_cents: 290,
    minimum_rides: 8,
  };
  // Break-even at the 12th ride, single tickets at the 10th, the minimum at 8.
  const after = (count: number, pass = terms) =>
    payback(pass, Array.from({ length: count }, () => ({ service_date: "2026-12-10" })), "2026-12-20");
  // A pass without the prices of its days: only its rides and its goal.
  const unpriced = (rides: number, minimum = 8) => ({ rides, minimum, breakEven: null, breakEvenSingle: null, singleShown: false, priced: false });
  const milestone = (name: "minimum" | "cheaper_than_single" | "paid_back" | "bonus") => ({ type: "pass_milestone", milestone: name }) as const;
  const progress = (rule: RewardRule, rides: RewardRide[], passes: Parameters<typeof rewardProgress>[1]["passes"] = []) => rewardProgress(rule, { rides, passes });

  it("counts the rides, the lines, and the rides of the best day", () => {
    const three = [ride(), ride({ planned_departure: "08:30" }), ride({ service_date: "2026-12-15" })];

    expect(progress({ type: "ride_count", rides: 5 }, three)).toEqual({ done: 3, needed: 5 });
    expect(progress({ type: "distinct_lines", lines: 2 }, three)).toEqual({ done: 1, needed: 2 });
    expect(progress({ type: "rides_one_day", rides: 3 }, three)).toEqual({ done: 2, needed: 3 });
    expect(progress({ type: "ride_count", rides: 1 }, [])).toEqual({ done: 0, needed: 1 });
  });

  // No share of a weekend or of a transfer: one or none.
  it("counts a weekend ride and a transfer as one or none", () => {
    expect(progress({ type: "weekend_ride" }, [ride({ service_date: "2026-12-18" })])).toEqual({ done: 0, needed: 1 });
    expect(progress({ type: "weekend_ride" }, [ride({ service_date: "2026-12-19" })])).toEqual({ done: 1, needed: 1 });
    expect(progress({ type: "transfer", within_minutes: 60 }, [ride({ planned_departure: "07:00" }), ride({ planned_departure: "08:30" })])).toEqual({ done: 0, needed: 1 });
    expect(progress({ type: "transfer", within_minutes: 60 }, [ride({ planned_departure: "07:00" }), ride({ planned_departure: "07:40" })])).toEqual({ done: 1, needed: 1 });
  });

  // The longest ride so far, from rides with both times, as the statistics
  // count a travel time.
  it("measures the longest ride against the minutes the rule asks", () => {
    const rule = { type: "ride_minutes", minutes: 30 } as const;

    expect(progress(rule, [ride({ planned_arrival: "08:04" }), ride({ planned_departure: "10:00", planned_arrival: "10:12" })])).toEqual({ done: 22, needed: 30 });
    expect(progress(rule, [ride({ planned_departure: null, planned_arrival: null })])).toEqual({ done: 0, needed: 30 });
    expect(progress(rule, [ride({ planned_departure: "07:42", planned_arrival: "08:02", departure_delay_min: 0, arrival_delay_min: 25 })])).toEqual({ done: 45, needed: 30 });
  });

  it("says that a milestone of a pass needs a pass, without one", () => {
    for (const name of ["minimum", "cheaper_than_single", "paid_back", "bonus"] as const) expect(progress(milestone(name), [ride()])).toEqual({ missing: "pass" });
  });

  // The goal of a pass is its own: no price needed. The others need the
  // prices of the days of the pass.
  it("counts the rides on a pass against its goal, also without prices, and says that the others need prices", () => {
    expect(progress(milestone("minimum"), [], [unpriced(4)])).toEqual({ done: 4, needed: 8 });
    for (const name of ["cheaper_than_single", "paid_back", "bonus"] as const) expect(progress(milestone(name), [], [unpriced(4)])).toEqual({ missing: "tariff" });
  });

  it("counts the rides on a priced pass against the ride each milestone names", () => {
    expect(progress(milestone("minimum"), [], [after(5)])).toEqual({ done: 5, needed: 8 });
    expect(progress(milestone("cheaper_than_single"), [], [after(5)])).toEqual({ done: 5, needed: 10 });
    expect(progress(milestone("paid_back"), [], [after(5)])).toEqual({ done: 5, needed: 12 });
    expect(progress(milestone("bonus"), [], [after(5)])).toEqual({ done: 5, needed: 13 });
  });

  // Single tickets that do not win before the ride card, and a free ride
  // card, are no goal of that pass: it can never reach them.
  it("says that a milestone is no goal of the passes there are", () => {
    expect(progress(milestone("cheaper_than_single"), [], [after(5, { ...terms, single_cents: 200 })])).toEqual({ missing: "no_goal" });
    expect(progress(milestone("paid_back"), [], [after(5, { ...terms, ride_card_cents: 0 })])).toEqual({ missing: "no_goal" });
    expect(progress(milestone("bonus"), [], [after(5, { ...terms, ride_card_cents: 0 })])).toEqual({ missing: "no_goal" });
  });

  // A pass without prices may still reach it once its prices are known:
  // that is not known yet, so never "no goal".
  it("says that prices are missing, not that no pass can reach it, while a pass has no prices", () => {
    expect(progress(milestone("paid_back"), [], [unpriced(4), after(5, { ...terms, ride_card_cents: 0 })])).toEqual({ missing: "tariff" });
    expect(progress(milestone("cheaper_than_single"), [], [after(5, { ...terms, single_cents: 200 }), unpriced(4)])).toEqual({ missing: "tariff" });
    // A pass with a figure gives it, whatever another pass lacks.
    expect(progress(milestone("paid_back"), [], [unpriced(4), after(5)])).toEqual({ done: 5, needed: 12 });
  });

  it("takes the pass nearest to a milestone", () => {
    expect(progress(milestone("paid_back"), [], [after(3), after(11), unpriced(30)])).toEqual({ done: 11, needed: 12 });
    expect(progress(milestone("minimum"), [], [unpriced(4, 5), unpriced(7, 10)])).toEqual({ done: 4, needed: 5 });
  });

  // Earned exactly when done reaches needed: the bar is full exactly when
  // rewardEarned says so, for every rule type, on many sets of rides.
  it("is reached exactly when the reward is earned", () => {
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % below;
    };
    const clock = () => `${String(random(24)).padStart(2, "0")}:${String(random(60)).padStart(2, "0")}`;
    const rules: RewardRule[] = [
      { type: "ride_count", rides: 5 },
      { type: "distinct_lines", lines: 3 },
      { type: "rides_one_day", rides: 3 },
      { type: "weekend_ride" },
      { type: "ride_minutes", minutes: 30 },
      { type: "transfer", within_minutes: 60 },
      ...(["minimum", "cheaper_than_single", "paid_back", "bonus"] as const).map(milestone),
    ];
    for (let round = 0; round < 300; round++) {
      const rides = Array.from({ length: random(9) }, () =>
        ride({
          service_date: `2026-12-${String(14 + random(7))}`,
          line_id: `line-${String(random(4))}`,
          planned_departure: random(6) === 0 ? null : clock(),
          planned_arrival: random(6) === 0 ? null : clock(),
          departure_delay_min: random(3) === 0 ? null : random(20),
          arrival_delay_min: random(3) === 0 ? null : random(20),
        }),
      );
      const passes = Array.from({ length: random(3) }, () =>
        random(3) === 0 ? unpriced(random(20), 1 + random(15)) : after(random(20), { ...terms, single_cents: random(2) === 0 ? 200 : 290 }),
      );
      for (const rule of rules) {
        const shown = rewardProgress(rule, { rides, passes });
        const reached = "done" in shown && shown.done >= shown.needed;
        expect(reached, `${JSON.stringify(rule)} on ${JSON.stringify({ rides, passes })}`).toBe(rewardEarned(rule, { rides, passes }));
      }
    }
  });
});

// The rewards as a list shows them: the earned first, then from the nearest
// to the farthest, and last those without a figure.
describe("the order of the rewards", () => {
  const of = (done: number, needed: number) => ({ done, needed });
  it("puts the earned first, then the nearest, and those without a figure last, each in its own order", () => {
    const rewards = [
      { name: "far", progress: of(1, 10) },
      { name: "no pass", progress: { missing: "pass" } as const },
      { name: "earned first", progress: of(1, 1) },
      { name: "near", progress: of(22, 30) },
      { name: "none yet", progress: of(0, 1) },
      // More than the rule asks is earned, no more.
      { name: "earned second", progress: of(7, 5) },
      { name: "half", progress: of(1, 2) },
      { name: "also half", progress: of(5, 10) },
      { name: "no price", progress: { missing: "tariff" } as const },
    ];

    expect(inRewardOrder(rewards, (reward) => reward.progress).map((reward) => reward.name)).toEqual([
      "earned first",
      "earned second",
      "near",
      "half",
      "also half",
      "far",
      "none yet",
      "no pass",
      "no price",
    ]);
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

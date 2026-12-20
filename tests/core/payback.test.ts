// The payback screen: when a pass has paid for itself against a ride card and
// against single tickets, as the artefact counts it. The prices are made up;
// real tariffs live in the database, never in the code.
import { describe, expect, it } from "vitest";
import { payback, paybackMilestone, type PassTerms } from "@turfer/core";

// A ride card of 8 rides puts a ride at 237.5 cents. 2750 cents is 11.58 of
// those, so the pass pays for itself at the 12th ride; against single tickets
// of 290 cents already at the 10th.
const pass: PassTerms = {
  first_day: "2026-12-05",
  last_day: "2027-01-03",
  price_cents: 2750,
  ride_card_cents: 1900,
  ride_card_rides: 8,
  single_cents: 290,
  minimum_rides: 8,
};

const ridesOn = (count: number, day = "2026-12-10") =>
  Array.from({ length: count }, () => ({ service_date: day }));
const at = (terms: PassTerms, count: number, today = "2026-12-20") => payback(terms, ridesOn(count), today);

describe("break-even", () => {
  it("is the first ride where the pass costs less than the ride card and single tickets", () => {
    const view = at(pass, 0);

    expect(view.breakEven).toBe(12);
    expect(view.breakEvenSingle).toBe(10);
    expect(view.singleShown).toBe(true);
    expect(view.minimum).toBe(8);
    expect(view.rideCardUnitCents).toBe(237.5);
  });

  // At exactly the price the pass has not paid for itself yet.
  it("needs one ride more when the price is a whole number of rides", () => {
    const even = { ...pass, price_cents: 2000, ride_card_cents: 2000, ride_card_rides: 10, single_cents: 200 };
    const view = at(even, 10);

    expect(view.breakEven).toBe(11);
    expect(view.breakEvenSingle).toBe(11);
    // Single tickets are no separate goal when they win no sooner.
    expect(view.singleShown).toBe(false);
    expect(view.stage).toEqual({ kind: "minimum_reached", ridesToSingle: null, ridesToBreakEven: 1 });
  });

  it("draws a route of whole rows of five stops, at least 5 and at most 40", () => {
    expect(at(pass, 0).routeStops).toBe(15);
    expect(at({ ...pass, minimum_rides: 3, price_cents: 700 }, 0).routeStops).toBe(5);
    expect(at({ ...pass, minimum_rides: 21 }, 0).routeStops).toBe(25);
    expect(at({ ...pass, price_cents: 20_000, single_cents: 600 }, 0).routeStops).toBe(40);
  });
});

describe("stage", () => {
  it("follows the rides from start to bonus", () => {
    expect(at(pass, 0).stage).toEqual({ kind: "start" });
    expect(at(pass, 1).stage).toEqual({ kind: "to_minimum", ridesLeft: 7 });
    expect(at(pass, 7).stage).toEqual({ kind: "to_minimum", ridesLeft: 1 });
    expect(at(pass, 8).stage).toEqual({ kind: "minimum_reached", ridesToSingle: 2, ridesToBreakEven: 4 });
    expect(at(pass, 9).stage).toEqual({ kind: "minimum_reached", ridesToSingle: 1, ridesToBreakEven: 3 });
    expect(at(pass, 10).stage).toEqual({ kind: "cheaper_than_single", ridesToBreakEven: 2 });
    expect(at(pass, 11).stage).toEqual({ kind: "cheaper_than_single", ridesToBreakEven: 1 });
    expect(at(pass, 12).stage).toEqual({ kind: "paid_back" });
    expect(at(pass, 13).stage).toEqual({ kind: "bonus", bonusRides: 1, profitCents: 337.5 });
  });

  // Money first: the title says what the cheer at that ride says, also when
  // the minimum lies further. The artefact still asked for the minimum here.
  it("tells the pass paid for itself before the minimum is reached", () => {
    const cheap = { ...pass, price_cents: 1000, ride_card_cents: 2000, ride_card_rides: 10, single_cents: 250, minimum_rides: 10 };

    expect(at(cheap, 4).stage).toEqual({ kind: "to_minimum", ridesLeft: 6 });
    expect(at(cheap, 5).breakEvenSingle).toBe(5);
    expect(at(cheap, 5).stage).toEqual({ kind: "cheaper_than_single", ridesToBreakEven: 1 });
    expect(at(cheap, 6).breakEven).toBe(6);
    expect(at(cheap, 6).stage).toEqual({ kind: "paid_back" });
    expect(at(cheap, 7).stage).toEqual({ kind: "bonus", bonusRides: 1, profitCents: 400 });
    expect(at(cheap, 10).stage).toEqual({ kind: "bonus", bonusRides: 4, profitCents: 1000 });
  });

  it("never contradicts the cheer: every goal a ride passes shows in the title", () => {
    const cheap = { ...pass, price_cents: 1000, ride_card_cents: 2000, ride_card_rides: 10, single_cents: 250, minimum_rides: 10 };
    for (const terms of [pass, cheap]) {
      for (let count = 0; count < 20; count++) {
        const cheer = paybackMilestone(terms, count, count + 1);
        const { kind } = at(terms, count + 1).stage;
        if (cheer === "paid_back") expect(kind).toBe("paid_back");
        if (cheer === "cheaper_than_single") expect(kind).toBe("cheaper_than_single");
        if (cheer === "minimum") expect(["minimum_reached", "cheaper_than_single", "bonus"]).toContain(kind);
      }
    }
  });
});

describe("tiles", () => {
  it("value the rides at the ride card and at single tickets", () => {
    const view = at(pass, 10);

    expect(view.rides).toBe(10);
    expect(view.valueCents).toBe(2375);
    expect(view.singleValueCents).toBe(2900);
    expect(view.priceCents).toBe(2750);
    expect(view.shareOfPrice).toBe(2375 / 2750);
    expect(view.costPerRideCents).toBe(275);
    expect(view.beatsRideCard).toBe(false);
  });

  it("say when a ride on the pass costs less than one on the ride card", () => {
    expect(at(pass, 12).beatsRideCard).toBe(true);
    expect(at(pass, 12).costPerRideCents).toBe(2750 / 12);
  });

  it("have no cost per ride without rides", () => {
    expect(at(pass, 0).costPerRideCents).toBeNull();
    expect(at(pass, 0).beatsRideCard).toBe(false);
  });

  it("tell what break-even is worth", () => {
    expect(at(pass, 0).atBreakEven).toEqual({ valueCents: 2850, costPerRideCents: 2750 / 12 });
  });

  it("count only the rides within the pass, its first and last day included", () => {
    const view = payback(
      pass,
      [
        { service_date: "2026-12-04" },
        { service_date: "2026-12-05" },
        { service_date: "2027-01-03" },
        { service_date: "2027-01-04" },
      ],
      "2026-12-20",
    );

    expect(view.rides).toBe(2);
  });
});

describe("days of the pass", () => {
  it("count down to the first day", () => {
    expect(at(pass, 0, "2026-12-01").period).toEqual({ state: "upcoming", daysToStart: 4 });
  });

  it("count the days left, today included, and the rides a week to break even", () => {
    expect(at(pass, 4, "2026-12-05").period).toEqual({
      state: "running",
      daysLeft: 30,
      ridesToBreakEven: 8,
      ridesPerWeek: 8 / (30 / 7),
    });
    expect(at(pass, 4, "2027-01-03").period).toEqual({
      state: "running",
      daysLeft: 1,
      ridesToBreakEven: 8,
      ridesPerWeek: 56,
    });
  });

  it("need no rides a week once the pass paid for itself", () => {
    expect(at(pass, 12, "2026-12-20").period).toEqual({
      state: "running",
      daysLeft: 15,
      ridesToBreakEven: 0,
      ridesPerWeek: null,
    });
  });

  it("are over after the last day", () => {
    expect(at(pass, 4, "2027-01-04").period).toEqual({ state: "ended" });
  });
});

// A tariff may be zero cents, such as free travel for small children. Every
// figure stays a number or null, never Infinity or NaN.
describe("free tariffs", () => {
  const finite = (value: unknown): boolean =>
    typeof value === "number"
      ? Number.isFinite(value)
      : value === null || typeof value !== "object" || Object.values(value).every(finite);

  it("never pay back against a free ride card", () => {
    const freeCard = { ...pass, ride_card_cents: 0 };
    for (const count of [0, 8, 10, 30]) expect(finite(at(freeCard, count)), String(count)).toBe(true);

    expect(at(freeCard, 0).breakEven).toBeNull();
    expect(at(freeCard, 0).atBreakEven).toBeNull();
    expect(at(freeCard, 0).routeStops).toBe(10);
    expect(at(freeCard, 9).stage).toEqual({ kind: "minimum_reached", ridesToSingle: 1, ridesToBreakEven: null });
    expect(at(freeCard, 30).stage).toEqual({ kind: "cheaper_than_single", ridesToBreakEven: null });
    expect(at(freeCard, 30, "2026-12-20").period).toEqual({
      state: "running",
      daysLeft: 15,
      ridesToBreakEven: null,
      ridesPerWeek: null,
    });
    expect(paybackMilestone(freeCard, 9, 10)).toBe("cheaper_than_single");
  });

  it("never beat free single tickets", () => {
    const freeSingle = { ...pass, single_cents: 0 };
    for (const count of [0, 12, 30]) expect(finite(at(freeSingle, count)), String(count)).toBe(true);

    expect(at(freeSingle, 0).breakEvenSingle).toBeNull();
    expect(at(freeSingle, 0).singleShown).toBe(false);
    expect(at(freeSingle, 8).stage).toEqual({ kind: "minimum_reached", ridesToSingle: null, ridesToBreakEven: 4 });
    expect(at(freeSingle, 12).stage).toEqual({ kind: "paid_back" });
  });

  it("count a free pass as paid back from the first ride", () => {
    const freePass = { ...pass, price_cents: 0 };
    for (const count of [0, 1, 5]) expect(finite(at(freePass, count)), String(count)).toBe(true);

    expect(at(freePass, 0).shareOfPrice).toBeNull();
    expect(at(freePass, 1).stage).toEqual({ kind: "paid_back" });
    expect(at(freePass, 2).stage).toEqual({ kind: "bonus", bonusRides: 1, profitCents: 475 });
    expect(at(freePass, 2).costPerRideCents).toBe(0);
  });
});

describe("milestones", () => {
  it("cheer when a ride passes a goal, break-even before the minimum", () => {
    expect(paybackMilestone(pass, 7, 8)).toBe("minimum");
    expect(paybackMilestone(pass, 9, 10)).toBe("cheaper_than_single");
    expect(paybackMilestone(pass, 11, 12)).toBe("paid_back");
    expect(paybackMilestone(pass, 7, 12)).toBe("paid_back");
    expect(paybackMilestone(pass, 10, 11)).toBeNull();
    expect(paybackMilestone(pass, 12, 11)).toBeNull();
  });

  it("never cheer single tickets when they are no separate goal", () => {
    const even = { ...pass, price_cents: 2000, ride_card_cents: 2000, ride_card_rides: 10, single_cents: 200 };

    expect(paybackMilestone(even, 10, 11)).toBe("paid_back");
    for (let count = 0; count < 10; count++) expect(paybackMilestone(even, count, count + 1)).not.toBe("cheaper_than_single");
  });
});

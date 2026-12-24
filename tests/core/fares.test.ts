// The prices a pass is weighed against come from the tariffs in the
// database: the single ticket and the ride card, for the age group of the
// Turfer, at the tariff of the day of each ride. Not one price is in the code;
// these are made up. Without an age group or a tariff on a day there is no
// amount, never a guess.
import { describe, expect, it } from "vitest";
import {
  type ProfileAgeGroup,
  type Tariffs,
  type WalletItem,
  ageGroupOn,
  passPricing,
  milestoneBetween,
  passState,
  payback,
  priceOf,
  ridesOfPass,
} from "@turfer/core";

const catalogue: Tariffs = {
  age_groups: [
    { code: "adult", min_age: 25, max_age: 64, sort_order: 2 },
    { code: "youth", min_age: 12, max_age: 24, sort_order: 1 },
  ],
  products: [
    { code: "single", kind: "single", rides: null, period_months: null },
    // The smaller card first: the pass is weighed against the larger one.
    { code: "card_5", kind: "ride_card", rides: 5, period_months: null },
    { code: "card_10", kind: "ride_card", rides: 10, period_months: null },
    { code: "year", kind: "period", rides: null, period_months: 12 },
  ],
  tariffs: [
    { product_code: "single", age_group_code: "adult", price_cents: 300, valid_from: "2026-01-01", valid_until: "2027-01-01" },
    { product_code: "single", age_group_code: "adult", price_cents: 350, valid_from: "2027-01-01", valid_until: null },
    { product_code: "card_10", age_group_code: "adult", price_cents: 2000, valid_from: "2026-01-01", valid_until: "2027-01-01" },
    { product_code: "card_10", age_group_code: "adult", price_cents: 2400, valid_from: "2027-01-01", valid_until: null },
    { product_code: "card_5", age_group_code: "adult", price_cents: 1100, valid_from: "2026-01-01", valid_until: null },
    { product_code: "single", age_group_code: "youth", price_cents: 200, valid_from: "2026-01-01", valid_until: null },
    { product_code: "card_10", age_group_code: "youth", price_cents: 1500, valid_from: "2026-01-01", valid_until: null },
  ],
};

const group = (n: number, code: string, valid_from: string, deleted = false): ProfileAgeGroup => ({
  id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`,
  age_group_code: code,
  valid_from,
  version: n,
  deleted,
});

const pass: WalletItem = {
  id: "00000000-0000-4000-8000-000000000101",
  kind: "own",
  name: "Winterpas",
  price_cents: 2750,
  first_day: "2026-12-05",
  last_day: "2027-01-03",
  minimum_rides: 8,
  version: 1,
  deleted: false,
};
const rideOn = (service_date: string, wallet_item_id: string | null = pass.id, id = service_date) => ({ id, service_date, wallet_item_id, planned_departure: "07:42" });

describe("the age group of a day", () => {
  it("is the last one chosen on or before that day; a change applies from then on", () => {
    const groups = [group(1, "youth", "2026-01-01"), group(2, "adult", "2026-12-20")];

    expect(ageGroupOn(groups, "2026-12-19")).toBe("youth");
    expect(ageGroupOn(groups, "2026-12-20")).toBe("adult");
    expect(ageGroupOn(groups, "2025-12-31")).toBeNull();
  });

  it("forgets one that was wiped", () => {
    expect(ageGroupOn([group(1, "youth", "2026-01-01"), group(2, "adult", "2026-12-20", true)], "2026-12-24")).toBe("youth");
  });
});

describe("a price", () => {
  it("is the tariff of the day: from its first day, up to the day it no longer applies", () => {
    expect(priceOf(catalogue, "single", "adult", "2026-12-31")).toBe(300);
    expect(priceOf(catalogue, "single", "adult", "2027-01-01")).toBe(350);
    expect(priceOf(catalogue, "single", "adult", "2025-12-31")).toBeNull();
    expect(priceOf(catalogue, "card_10", "child", "2026-12-31")).toBeNull();
  });
});

describe("the rides of a pass", () => {
  it("are the rides logged with it, within its days, in the order they were taken", () => {
    const rides = [
      rideOn("2026-12-12", pass.id, "b"),
      rideOn("2026-12-10", pass.id, "a"),
      rideOn("2026-12-11", null, "single"),
      rideOn("2026-12-11", "00000000-0000-4000-8000-000000000102", "other pass"),
      rideOn("2026-12-04", pass.id, "before"),
      rideOn("2027-01-04", pass.id, "after"),
    ];

    expect(ridesOfPass(pass, rides).map((ride) => ride.id)).toEqual(["a", "b"]);
  });
});

describe("the terms of a pass", () => {
  const adult = [group(1, "adult", "2026-01-01")];

  it("weigh it against the single ticket and the ride card with the most rides, for the age group", () => {
    const priced = passPricing(pass, [rideOn("2026-12-10")], catalogue, adult, "2026-12-20");
    if (!("terms" in priced)) throw new Error(priced.missing);

    expect(priced.terms).toMatchObject({
      first_day: "2026-12-05",
      last_day: "2027-01-03",
      price_cents: 2750,
      minimum_rides: 8,
      ride_card_rides: 10,
      ride_card_cents: 2000,
      single_cents: 300,
    });
  });

  it("follow the age group of the Turfer", () => {
    const priced = passPricing(pass, [], catalogue, [group(1, "youth", "2026-01-01")], "2026-12-20");
    if (!("terms" in priced)) throw new Error(priced.missing);

    expect([priced.terms.ride_card_cents, priced.terms.single_cents]).toEqual([1500, 200]);
  });

  it("give no amount without an age group, or without a tariff on a day that counts", () => {
    expect(passPricing(pass, [], catalogue, [], "2026-12-20")).toEqual({ missing: "age_group" });
    expect(passPricing(pass, [rideOn("2026-12-10")], catalogue, [group(1, "adult", "2026-12-15")], "2026-12-20")).toEqual({
      missing: "age_group",
    });
    const noCard = { ...catalogue, tariffs: catalogue.tariffs.filter((tariff) => tariff.product_code !== "card_10") };
    expect(passPricing(pass, [], noCard, adult, "2026-12-20")).toEqual({ missing: "tariff" });
    const noRideCard = { ...catalogue, products: catalogue.products.filter((product) => product.kind !== "ride_card") };
    expect(passPricing(pass, [], noRideCard, adult, "2026-12-20")).toEqual({ missing: "tariff" });
  });

  // A price increase is a new tariff: a ride before it keeps the old price.
  // 2026 rides count at 200 cents of the ride card, 2027 rides at 240; the
  // pass of 2750 cents pays back once the rides together are worth more.
  it("count each ride at the tariff of its own day", () => {
    const rides = [
      ...Array.from({ length: 10 }, (_, n) => rideOn("2026-12-10", pass.id, `old${String(n)}`)),
      ...Array.from({ length: 3 }, (_, n) => rideOn("2027-01-02", pass.id, `new${String(n)}`)),
    ];
    const priced = passPricing(pass, rides, catalogue, adult, "2027-01-02");
    if (!("terms" in priced)) throw new Error(priced.missing);
    const view = payback(priced.terms, rides, "2027-01-02");

    // 10 × 200 + 3 × 240 = 2720 cents: not yet the 2750 of the pass.
    expect(view.valueCents).toBe(2720);
    expect(view.breakEven).toBe(14);
    expect(view.singleValueCents).toBe(10 * 300 + 3 * 350);
    // 10 single tickets of 300 cents are 3000, more than the pass.
    expect(view.breakEvenSingle).toBe(10);
    // Rides still to come count at the tariff of today.
    expect(priced.terms.ride_card_cents).toBe(2400);
  });

  // Rides still to come fall within the pass: for a pass that ended, the
  // tariff of its last day; for one that starts later, that of its first.
  it("price rides still to come within the days of the pass", () => {
    const ended = passPricing(pass, [], catalogue, adult, "2027-02-01");
    const later = passPricing({ ...pass, first_day: "2027-01-05", last_day: "2027-02-05" }, [], catalogue, adult, "2026-12-20");
    if (!("terms" in ended) || !("terms" in later)) throw new Error("no terms");

    expect(ended.terms.single_cents).toBe(350);
    expect(later.terms.single_cents).toBe(350);
  });
});

describe("the state of a pass", () => {
  const adult = [group(1, "adult", "2026-01-01")];
  const rides = [rideOn("2026-12-10", pass.id, "a"), rideOn("2026-12-11", pass.id, "b"), rideOn("2026-12-11", null, "single")];

  it("is its payback when every day has a price, over the rides logged with it", () => {
    const state = passState(pass, rides, catalogue, adult, "2026-12-20");
    if (state.kind !== "priced") throw new Error(state.kind);

    expect(state.rides.map((ride) => ride.id)).toEqual(["a", "b"]);
    expect(state.payback.rides).toBe(2);
    // 2750 cents against a ride card of 10 at 2000: the 14th ride.
    expect(state.payback.breakEven).toBe(14);
  });

  // Without prices the minimum still counts; nothing that needs money does.
  it("says what is missing, and still counts its rides against the minimum", () => {
    const state = passState(pass, rides, catalogue, [], "2026-12-20");

    expect(state).toMatchObject({ kind: "missing", missing: "age_group" });
    expect(state.progress).toEqual({ rides: 2, minimum: 8, breakEven: null, breakEvenSingle: null, singleShown: false });
  });

  it("gives the progress that the rewards read, priced or not", () => {
    const state = passState(pass, rides, catalogue, adult, "2026-12-20");

    expect(state.progress).toMatchObject({ rides: 2, minimum: 8, breakEven: 14, breakEvenSingle: 10, singleShown: true });
  });
});

// The milestone a new ride brings: each state weighed on its own, as a ride
// logged for an earlier day can make the rides before it worth more.
describe("the milestone between two states of a pass", () => {
  const cheap: Tariffs = {
    ...catalogue,
    tariffs: [
      { product_code: "single", age_group_code: "adult", price_cents: 300, valid_from: "2026-01-01", valid_until: null },
      // The ride card costs 2000 on 10 December only, 1000 after.
      { product_code: "card_10", age_group_code: "adult", price_cents: 2000, valid_from: "2026-12-10", valid_until: "2026-12-11" },
      { product_code: "card_10", age_group_code: "adult", price_cents: 1000, valid_from: "2026-12-11", valid_until: null },
    ],
  };
  const tenner = { ...pass, price_cents: 1000, minimum_rides: 30 };
  const adult = [group(1, "adult", "2026-01-01")];
  const later = Array.from({ length: 10 }, (_, n) => rideOn("2026-12-12", pass.id, `later${String(n)}`));

  // Ten rides at 1 euro make exactly the 10 euros: not yet paid back. One
  // ride logged for the 10th, at 2 euros, makes them worth 12.
  it("finds paid back after a ride on an earlier day at a higher price", () => {
    const before = passState(tenner, later, cheap, adult, "2026-12-20");
    const after = passState(tenner, [...later, rideOn("2026-12-10", pass.id, "earlier")], cheap, adult, "2026-12-20");

    expect(before.progress).toMatchObject({ rides: 10, breakEven: 11 });
    expect(after.progress).toMatchObject({ rides: 11, breakEven: 10 });
    expect(milestoneBetween(before.progress, after.progress)).toBe("paid_back");
  });

  it("names the first goal reached in the order of the cheer, and none for a goal reached before", () => {
    const progress = (rides: number) => ({ rides, minimum: 8, breakEven: 12, breakEvenSingle: 10, singleShown: true });

    expect(milestoneBetween(progress(7), progress(8))).toBe("minimum");
    expect(milestoneBetween(progress(9), progress(10))).toBe("cheaper_than_single");
    expect(milestoneBetween(progress(11), progress(12))).toBe("paid_back");
    expect(milestoneBetween(progress(12), progress(13))).toBeNull();
    expect(milestoneBetween(progress(4), progress(5))).toBeNull();
    // Several at once: break-even first, as the artefact cheered.
    expect(milestoneBetween(progress(7), progress(12))).toBe("paid_back");
    // Single tickets are a goal only when they come before the ride card.
    expect(milestoneBetween({ ...progress(9), singleShown: false }, { ...progress(10), singleShown: false })).toBeNull();
  });
});

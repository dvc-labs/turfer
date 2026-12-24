// The prices a pass is weighed against: the single ticket and the ride card,
// from the tariffs in the database, for the age group of the Turfer on the
// day of each ride. Not one price is in the code. Without an age group or a
// tariff on a day that counts, there is no amount: never a guess.
import type { Ride } from "../schemas/ride.ts";
import type { ProfileAgeGroup, Tariffs } from "../schemas/tariff.ts";
import type { WalletItem } from "../schemas/wallet.ts";
import { type DayPrices, type PassTerms, type Payback, type PaybackMilestone, payback } from "./payback.ts";

// The group a Turfer chose last, on or before the day. A change applies from
// then on; older rides keep the group of their day.
export function ageGroupOn(groups: readonly ProfileAgeGroup[], day: string): string | null {
  const chosen = groups
    .filter((group) => !group.deleted && group.valid_from <= day)
    .sort((a, b) => (a.valid_from < b.valid_from ? -1 : 1))
    .at(-1);
  return chosen?.age_group_code ?? null;
}

// The price of a product for an age group on a day: the tariff from its
// first day up to the day it no longer applies.
export function priceOf(catalogue: Tariffs, productCode: string, ageGroup: string, day: string): number | null {
  const tariff = catalogue.tariffs.find(
    (candidate) =>
      candidate.product_code === productCode &&
      candidate.age_group_code === ageGroup &&
      candidate.valid_from <= day &&
      (candidate.valid_until === null || day < candidate.valid_until),
  );
  return tariff?.price_cents ?? null;
}

type PassRide = Pick<Ride, "id" | "service_date" | "wallet_item_id" | "planned_departure">;

// The rides logged with the pass, within its days, in the order they were
// taken. A ride on a single ticket, or on another pass, is not one of them.
export function ridesOfPass<R extends PassRide>(pass: Pick<WalletItem, "id" | "first_day" | "last_day">, rides: readonly R[]): R[] {
  return rides
    .filter((ride) => ride.wallet_item_id === pass.id && ride.service_date >= pass.first_day && ride.service_date <= pass.last_day)
    .sort(
      (a, b) =>
        a.service_date.localeCompare(b.service_date) ||
        (a.planned_departure ?? "").localeCompare(b.planned_departure ?? "") ||
        a.id.localeCompare(b.id),
    );
}

export type PassPricing = { terms: PassTerms } | { missing: "age_group" | "tariff" };

// What a pass is weighed against: the single ticket, and the ride card that
// holds the most rides, as the artefact weighed against its ten-ride card.
export function passPricing(
  pass: Pick<WalletItem, "first_day" | "last_day" | "price_cents" | "minimum_rides">,
  rides: readonly Pick<Ride, "service_date">[],
  catalogue: Tariffs,
  groups: readonly ProfileAgeGroup[],
  today: string,
): PassPricing {
  const single = catalogue.products.find((product) => product.kind === "single");
  const card = catalogue.products
    .filter((product) => product.kind === "ride_card" && product.rides !== null)
    .sort((a, b) => (b.rides ?? 0) - (a.rides ?? 0))[0];
  if (!single || !card?.rides) return { missing: "tariff" };

  // Rides still to come fall within the days of the pass.
  const ahead = today < pass.first_day ? pass.first_day : today > pass.last_day ? pass.last_day : today;
  const days = [...new Set([ahead, ...rides.map((ride) => ride.service_date)])];
  const prices = new Map<string, DayPrices>();
  for (const day of days) {
    const group = ageGroupOn(groups, day);
    if (group === null) return { missing: "age_group" };
    const [rideCard, singleTicket] = [priceOf(catalogue, card.code, group, day), priceOf(catalogue, single.code, group, day)];
    if (rideCard === null || singleTicket === null) return { missing: "tariff" };
    prices.set(day, { ride_card_cents: rideCard, single_cents: singleTicket });
  }
  const next = prices.get(ahead)!;
  return {
    terms: {
      first_day: pass.first_day,
      last_day: pass.last_day,
      price_cents: pass.price_cents,
      minimum_rides: pass.minimum_rides,
      ride_card_rides: card.rides,
      ride_card_cents: next.ride_card_cents,
      single_cents: next.single_cents,
      priceOn: (day) => prices.get(day) ?? next,
    },
  };
}

// How far a pass is, as the payback screen and the rewards read it.
// progress is what the rewards need; without prices it still holds the
// rides against the minimum, and nothing that needs money.
export type PassProgress = Pick<Payback, "rides" | "minimum" | "breakEven" | "breakEvenSingle" | "singleShown">;

export type PassState<R> =
  | { kind: "priced"; rides: R[]; terms: PassTerms; payback: Payback; progress: PassProgress }
  | { kind: "missing"; rides: R[]; missing: "age_group" | "tariff"; progress: PassProgress };

export function passState<R extends PassRide>(
  pass: Pick<WalletItem, "id" | "first_day" | "last_day" | "price_cents" | "minimum_rides">,
  rides: readonly R[],
  catalogue: Tariffs,
  groups: readonly ProfileAgeGroup[],
  today: string,
): PassState<R> {
  const onPass = ridesOfPass(pass, rides);
  const pricing = passPricing(pass, onPass, catalogue, groups, today);
  if ("missing" in pricing) {
    return {
      kind: "missing",
      rides: onPass,
      missing: pricing.missing,
      progress: { rides: onPass.length, minimum: pass.minimum_rides, breakEven: null, breakEvenSingle: null, singleShown: false },
    };
  }
  const view = payback(pricing.terms, onPass, today);
  const { rides: count, minimum, breakEven, breakEvenSingle, singleShown } = view;
  return { kind: "priced", rides: onPass, terms: pricing.terms, payback: view, progress: { rides: count, minimum, breakEven, breakEvenSingle, singleShown } };
}

// The goal a new ride brought a pass to, for a moment of cheer: break-even
// first, then the minimum, then single tickets when they are a goal of their
// own, as the artefact cheered. Each state is weighed on its own: a ride
// logged for an earlier day, at another tariff, can make the rides before it
// worth more, so the rides before are no part of the rides after.
export function milestoneBetween(before: PassProgress, after: PassProgress): PaybackMilestone | null {
  const reached = (progress: PassProgress): Record<PaybackMilestone, boolean> => ({
    paid_back: progress.breakEven !== null && progress.rides >= progress.breakEven,
    minimum: progress.rides >= progress.minimum,
    cheaper_than_single: progress.singleShown && progress.breakEvenSingle !== null && progress.rides >= progress.breakEvenSingle,
  });
  const [was, is] = [reached(before), reached(after)];
  return (["paid_back", "minimum", "cheaper_than_single"] as const).find((goal) => is[goal] && !was[goal]) ?? null;
}

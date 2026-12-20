// The payback screen: when a pass pays for itself against the ride card and
// against single tickets, counted as in the artefact. The prices come in
// whole cents from the tariffs in the database, never from the code. Figures
// come back exact, a cost per ride can be a fraction of a cent; the screen
// rounds them.
import type { Ride } from "../schemas/ride.ts";

export interface PassTerms {
  // The pass counts the rides from its first to its last day, both included.
  first_day: string;
  last_day: string;
  price_cents: number;
  // The ride card it is compared with, and how many rides that card holds.
  ride_card_cents: number;
  ride_card_rides: number;
  single_cents: number;
  // The goal the Turfer set.
  minimum_rides: number;
}

export type PaybackStage =
  | { kind: "start" }
  | { kind: "to_minimum"; ridesLeft: number }
  // ridesToSingle is null when single tickets are no goal of their own, and
  // ridesToBreakEven when the ride card is free: the pass never beats it.
  | { kind: "minimum_reached"; ridesToSingle: number | null; ridesToBreakEven: number | null }
  | { kind: "cheaper_than_single"; ridesToBreakEven: number | null }
  | { kind: "paid_back" }
  | { kind: "bonus"; bonusRides: number; profitCents: number };

export type PassPeriod =
  | { state: "upcoming"; daysToStart: number }
  | { state: "running"; daysLeft: number; ridesToBreakEven: number | null; ridesPerWeek: number | null }
  | { state: "ended" };

export interface Payback {
  rides: number;
  minimum: number;
  // The first ride at which the pass costs less than the ride card; null
  // when the ride card is free, as a pass never beats it.
  breakEven: number | null;
  // The same against single tickets.
  breakEvenSingle: number | null;
  // Single tickets are a goal of their own only when they win sooner.
  singleShown: boolean;
  // The stops on the route of the screen: whole rows of five, 5 to 40.
  routeStops: number;
  stage: PaybackStage;
  priceCents: number;
  rideCardUnitCents: number;
  // The rides valued at the ride card and at single tickets.
  valueCents: number;
  singleValueCents: number;
  // Null for a free pass: there is nothing to pay back.
  shareOfPrice: number | null;
  costPerRideCents: number | null;
  beatsRideCard: boolean;
  atBreakEven: { valueCents: number; costPerRideCents: number } | null;
  period: PassPeriod;
}

export type PaybackMilestone = "paid_back" | "minimum" | "cheaper_than_single";

export function inPass(terms: PassTerms, day: string): boolean {
  return day >= terms.first_day && day <= terms.last_day;
}

// The first count of rides worth strictly more than the price, in whole
// numbers: at exactly the price the pass has not paid for itself yet. A
// tariff may be zero cents, such as free travel for small children: a pass
// never beats a free ticket.
const firstAbove = (priceTimesRides: number, perRides: number) =>
  perRides > 0 ? Math.floor(priceTimesRides / perRides) + 1 : null;

function goals(terms: PassTerms) {
  const breakEven = firstAbove(terms.price_cents * terms.ride_card_rides, terms.ride_card_cents);
  const breakEvenSingle = firstAbove(terms.price_cents, terms.single_cents);
  return {
    breakEven,
    breakEvenSingle,
    singleShown: breakEvenSingle !== null && (breakEven === null || breakEvenSingle < breakEven),
    minimum: terms.minimum_rides,
    unit: terms.ride_card_cents / terms.ride_card_rides,
  };
}

// Money first: a goal the pass reached shows, also when the minimum lies
// further, so the title never contradicts the cheer at that ride. The
// artefact asked for the minimum first; Turfer differs on purpose.
function stageAt(terms: PassTerms, rides: number): PaybackStage {
  const { breakEven, breakEvenSingle, singleShown, minimum, unit } = goals(terms);
  if (rides === 0) return { kind: "start" };
  if (breakEven !== null && rides > breakEven) {
    return { kind: "bonus", bonusRides: rides - breakEven, profitCents: rides * unit - terms.price_cents };
  }
  if (rides === breakEven) return { kind: "paid_back" };
  const ridesToBreakEven = breakEven === null ? null : breakEven - rides;
  if (singleShown && breakEvenSingle !== null && rides >= breakEvenSingle) {
    return { kind: "cheaper_than_single", ridesToBreakEven };
  }
  if (rides < minimum) return { kind: "to_minimum", ridesLeft: minimum - rides };
  return {
    kind: "minimum_reached",
    ridesToSingle: singleShown && breakEvenSingle !== null ? breakEvenSingle - rides : null,
    ridesToBreakEven,
  };
}

function periodOn(terms: PassTerms, today: string, ridesToBreakEven: number | null): PassPeriod {
  const day = Temporal.PlainDate.from(today);
  if (today < terms.first_day) {
    return { state: "upcoming", daysToStart: day.until(Temporal.PlainDate.from(terms.first_day)).days };
  }
  if (today > terms.last_day) return { state: "ended" };
  const daysLeft = day.until(Temporal.PlainDate.from(terms.last_day)).days + 1;
  return {
    state: "running",
    daysLeft,
    ridesToBreakEven: ridesToBreakEven === null ? null : Math.max(0, ridesToBreakEven),
    ridesPerWeek: ridesToBreakEven !== null && ridesToBreakEven > 0 ? ridesToBreakEven / (daysLeft / 7) : null,
  };
}

export function payback(terms: PassTerms, rides: readonly Pick<Ride, "service_date">[], today: string): Payback {
  const count = rides.filter((ride) => inPass(terms, ride.service_date)).length;
  const { breakEven, breakEvenSingle, singleShown, minimum, unit } = goals(terms);
  const valueCents = (count * terms.ride_card_cents) / terms.ride_card_rides;
  return {
    rides: count,
    minimum,
    breakEven,
    breakEvenSingle,
    singleShown,
    routeStops: Math.min(40, Math.max(5, Math.ceil(Math.max(minimum, breakEven ?? 0) / 5) * 5)),
    stage: stageAt(terms, count),
    priceCents: terms.price_cents,
    rideCardUnitCents: unit,
    valueCents,
    singleValueCents: count * terms.single_cents,
    shareOfPrice: terms.price_cents > 0 ? valueCents / terms.price_cents : null,
    costPerRideCents: count > 0 ? terms.price_cents / count : null,
    // In whole numbers: price / rides < card / card rides.
    beatsRideCard: count > 0 && terms.price_cents * terms.ride_card_rides < terms.ride_card_cents * count,
    atBreakEven:
      breakEven === null
        ? null
        : {
            valueCents: (breakEven * terms.ride_card_cents) / terms.ride_card_rides,
            costPerRideCents: terms.price_cents / breakEven,
          },
    period: periodOn(terms, today, breakEven === null ? null : breakEven - count),
  };
}

// The goal a new ride passes, for a moment of cheer: break-even first, then
// the minimum, then single tickets when they are a goal of their own.
export function paybackMilestone(terms: PassTerms, before: number, after: number): PaybackMilestone | null {
  const { breakEven, breakEvenSingle, singleShown, minimum } = goals(terms);
  const passes = (goal: number | null) => goal !== null && before < goal && after >= goal;
  if (passes(breakEven)) return "paid_back";
  if (passes(minimum)) return "minimum";
  if (singleShown && passes(breakEvenSingle)) return "cheaper_than_single";
  return null;
}

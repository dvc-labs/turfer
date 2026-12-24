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
  // The prices on the day of a ride. Each ride then counts at the tariff of
  // its own day, and ride_card_cents and single_cents are the prices for the
  // rides still to come. Without it, every ride counts at those.
  priceOn?: (day: string) => DayPrices;
}

export interface DayPrices {
  ride_card_cents: number;
  single_cents: number;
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

// The prices of each ride, in the order the rides were taken.
const pricesOf = (terms: PassTerms, days: readonly string[]): DayPrices[] =>
  days.map((day) => terms.priceOn?.(day) ?? { ride_card_cents: terms.ride_card_cents, single_cents: terms.single_cents });

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

// The first count of rides worth strictly more than the target, in whole
// numbers: at exactly the price the pass has not paid for itself yet. The
// rides taken count at the price of their day, the rides still to come at
// the next price. A tariff may be zero cents, such as free travel for small
// children: a pass never beats a free ticket.
function firstAbove(target: number, values: readonly number[], next: number): number | null {
  let total = 0;
  for (const [at, value] of values.entries()) {
    total += value;
    if (total > target) return at + 1;
  }
  return next > 0 ? values.length + Math.floor((target - total) / next) + 1 : null;
}

// days: those of the rides on the pass, in order. With one price for every
// day, they change nothing.
function goals(terms: PassTerms, days: readonly string[]) {
  const prices = pricesOf(terms, days);
  const cards = prices.map((price) => price.ride_card_cents);
  const singles = prices.map((price) => price.single_cents);
  // Compared in cents of the whole card, so nothing is a fraction.
  const breakEven = firstAbove(terms.price_cents * terms.ride_card_rides, cards, terms.ride_card_cents);
  const breakEvenSingle = firstAbove(terms.price_cents, singles, terms.single_cents);
  // What the first rides are worth at the ride card: those taken at their
  // own price, the rest at the next.
  const wholeCards = (rides: number) => sum(cards.slice(0, rides)) + Math.max(0, rides - cards.length) * terms.ride_card_cents;
  return {
    breakEven,
    breakEvenSingle,
    singleShown: breakEvenSingle !== null && (breakEven === null || breakEvenSingle < breakEven),
    minimum: terms.minimum_rides,
    unit: terms.ride_card_cents / terms.ride_card_rides,
    wholeCards,
    cardValue: (rides: number) => wholeCards(rides) / terms.ride_card_rides,
    singleValue: (rides: number) => sum(singles.slice(0, rides)) + Math.max(0, rides - singles.length) * terms.single_cents,
  };
}

// Money first: a goal the pass reached shows, also when the minimum lies
// further, so the title never contradicts the cheer at that ride. The
// artefact asked for the minimum first; Turfer differs on purpose.
function stageAt(terms: PassTerms, days: readonly string[]): PaybackStage {
  const { breakEven, breakEvenSingle, singleShown, minimum, cardValue } = goals(terms, days);
  const rides = days.length;
  if (rides === 0) return { kind: "start" };
  if (breakEven !== null && rides > breakEven) {
    return { kind: "bonus", bonusRides: rides - breakEven, profitCents: cardValue(rides) - terms.price_cents };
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

// Where today stands in the days of a pass; also for a pass without prices.
export function passPeriod(terms: Pick<PassTerms, "first_day" | "last_day">, today: string, ridesToBreakEven: number | null): PassPeriod {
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
  const days = rides
    .map((ride) => ride.service_date)
    .filter((day) => inPass(terms, day))
    .sort();
  const count = days.length;
  const { breakEven, breakEvenSingle, singleShown, minimum, unit, wholeCards, cardValue, singleValue } = goals(terms, days);
  const valueCents = cardValue(count);
  return {
    rides: count,
    minimum,
    breakEven,
    breakEvenSingle,
    singleShown,
    routeStops: Math.min(40, Math.max(5, Math.ceil(Math.max(minimum, breakEven ?? 0) / 5) * 5)),
    stage: stageAt(terms, days),
    priceCents: terms.price_cents,
    rideCardUnitCents: unit,
    valueCents,
    singleValueCents: singleValue(count),
    shareOfPrice: terms.price_cents > 0 ? valueCents / terms.price_cents : null,
    costPerRideCents: count > 0 ? terms.price_cents / count : null,
    // In whole numbers: the price, against the rides at the card's price.
    beatsRideCard: count > 0 && terms.price_cents * terms.ride_card_rides < wholeCards(count),
    atBreakEven:
      breakEven === null
        ? null
        : {
            valueCents: cardValue(breakEven),
            costPerRideCents: terms.price_cents / breakEven,
          },
    period: passPeriod(terms, today, breakEven === null ? null : breakEven - count),
  };
}

// The goal a new ride passes, for a moment of cheer: break-even first, then
// the minimum, then single tickets when they are a goal of their own. days:
// those of the rides on the pass after the new one, in order, when prices
// change during the pass.
export function paybackMilestone(
  terms: PassTerms,
  before: number,
  after: number,
  days: readonly string[] = [],
): PaybackMilestone | null {
  const { breakEven, breakEvenSingle, singleShown, minimum } = goals(terms, days);
  const passes = (goal: number | null) => goal !== null && before < goal && after >= goal;
  if (passes(breakEven)) return "paid_back";
  if (passes(minimum)) return "minimum";
  if (singleShown && passes(breakEvenSingle)) return "cheaper_than_single";
  return null;
}

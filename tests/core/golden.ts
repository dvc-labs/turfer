// Turfer's figures for the made-up rides, in the shape of golden.json, so
// that one comparison checks them in Node and in every browser. No test
// framework here: e2e/core.spec.ts runs this file in the browsers.
import { inPass, milestoneBetween, payback, paybackMilestone, punctuality, rideStatistics, type PassTerms } from "@turfer/core";
import { daysSeenOn, daysWithRides, lineId, passes, passesAtOnce, rides, rows, stopId, today } from "./fixture.ts";

const round2 = (value: number) => Math.round(value * 100) / 100;
const km = (meters: number) => round2(meters / 1000);
const euros = (cents: number) => round2(cents / 100);
// The artefact shows the rides a week with at most one decimal, in Dutch.
const oneDecimal = new Intl.NumberFormat("nl-BE", { maximumFractionDigits: 1 });

const nameOf = new Map<string, string>();
for (const [, , line, from, to] of rows) {
  nameOf.set(lineId(line), line);
  nameOf.set(stopId(from), from);
  nameOf.set(stopId(to), to);
}
const name = (id: string) => nameOf.get(id) ?? `?${id}`;

const ridesOn = (count: number, day: string) => Array.from({ length: count }, () => ({ service_date: day }));

function statistics(terms: PassTerms) {
  const stats = rideStatistics(rides.filter((ride) => inPass(terms, ride.service_date)));
  const { delay } = stats;
  return {
    totals: {
      rides: stats.rides,
      timedRides: stats.time.rides,
      minutes: stats.time.minutes,
      averageMinutes: stats.time.averageMinutes === null ? null : round2(stats.time.averageMinutes),
      measuredRides: stats.distance.rides,
      km: km(stats.distance.meters),
      averageKm: stats.distance.averageMeters === null ? null : km(stats.distance.averageMeters),
      speed: {
        km: km(stats.speed.meters),
        minutes: stats.speed.minutes,
        kmPerHour: stats.speed.kmPerHour === null ? null : round2(stats.speed.kmPerHour),
      },
      longest: stats.longest,
      farthest: stats.farthest && { rideId: stats.farthest.rideId, km: km(stats.farthest.meters) },
      delay: {
        known: delay.known,
        late: delay.late,
        lateMinutes: delay.lateMinutes,
        onTimePercent: delay.onTimeShare === null ? null : Math.round(delay.onTimeShare * 100),
        averageLateMinutes: delay.averageLateMinutes === null ? null : round2(delay.averageLateMinutes),
        averageDelayMinutes: delay.averageDelayMinutes === null ? null : round2(delay.averageDelayMinutes),
        worst: delay.worst,
      },
    },
    lines: stats.lines.map((line) => ({
      name: name(line.lineId),
      rides: line.rides,
      delayKnown: line.delayKnown,
      late: line.late,
    })),
    // The artefact shows the top five lines and stops, and six lines by delay.
    topLines: stats.lines.slice(0, 5).map((line) => ({ name: name(line.lineId), rides: line.rides })),
    topStops: stats.stops.slice(0, 5).map((stop) => ({ name: name(stop.stopId), visits: stop.visits })),
    punctuality: punctuality(stats)
      .slice(0, 6)
      .map((line) => ({ name: name(line.lineId), late: line.late, known: line.delayKnown })),
    days: Object.fromEntries(stats.days.map(({ day, rides: count }) => [day, count])),
  };
}

function paybackScreen(terms: PassTerms) {
  const first = payback(terms, [], today);
  const views = [];
  for (let count = 0; count <= first.routeStops + 2; count++) {
    const view = payback(terms, ridesOn(count, terms.first_day), today);
    const { stage } = view;
    views.push({
      rides: view.rides,
      stage: stage.kind === "bonus" ? { kind: "bonus", bonusRides: stage.bonusRides, profitEuros: euros(stage.profitCents) } : stage,
      valueEuros: euros(view.valueCents),
      singleValueEuros: view.singleShown ? euros(view.singleValueCents) : null,
      costPerRideEuros: view.costPerRideCents === null ? null : euros(view.costPerRideCents),
      beatsRideCard: view.beatsRideCard,
    });
  }
  return {
    breakEven: first.breakEven,
    breakEvenSingle: first.breakEvenSingle,
    singleShown: first.singleShown,
    routeStops: first.routeStops,
    minimum: first.minimum,
    views,
  };
}

function milestones(terms: PassTerms) {
  const { routeStops } = payback(terms, [], today);
  return Array.from({ length: routeStops + 2 }, (_, count) => paybackMilestone(terms, count, count + 1));
}

// The same cheers as the app works them out: from the progress of the pass
// before and after a ride (milestoneBetween), which also takes prices per
// day. The app never calls paybackMilestone: a golden test of that one alone
// said nothing of what a Turfer sees.
function milestonesInTheApp(terms: PassTerms) {
  const progress = (count: number) => {
    const { rides: counted, minimum, breakEven, breakEvenSingle, singleShown } = payback(terms, ridesOn(count, terms.first_day), today);
    return { rides: counted, minimum, breakEven, breakEvenSingle, singleShown };
  };
  const { routeStops } = payback(terms, [], today);
  return Array.from({ length: routeStops + 2 }, (_, count) => milestoneBetween(progress(count), progress(count + 1)));
}

function days() {
  return daysSeenOn.flatMap((day) =>
    daysWithRides.map((count) => {
      const { period } = payback(passes.basic, ridesOn(count, passes.basic.first_day), day);
      if (period.state !== "running") return { today: day, rides: count, ...period };
      return {
        today: day,
        rides: count,
        state: period.state,
        daysLeft: period.daysLeft,
        ridesPerWeekShown: period.ridesPerWeek === null ? null : oneDecimal.format(period.ridesPerWeek),
      };
    }),
  );
}

export function goldenFigures() {
  return {
    ridesInPass: payback(passes.basic, rides, today).rides,
    statistics: statistics(passes.basic),
    payback: Object.fromEntries(Object.entries(passes).map(([key, terms]) => [key, paybackScreen(terms)])),
    milestones: Object.fromEntries(Object.entries(passes).map(([key, terms]) => [key, milestones(terms)])),
    milestonesInTheApp: Object.fromEntries(Object.entries(passes).map(([key, terms]) => [key, milestonesInTheApp(terms)])),
    // One ride that reaches two goals: which one is cheered.
    milestonesAtOnce: Object.fromEntries(Object.entries(passesAtOnce).map(([key, terms]) => [key, milestones(terms)])),
    milestonesAtOnceInTheApp: Object.fromEntries(Object.entries(passesAtOnce).map(([key, terms]) => [key, milestonesInTheApp(terms)])),
    days: days(),
  };
}

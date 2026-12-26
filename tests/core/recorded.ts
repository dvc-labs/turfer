// What the artefact computed (golden.json), in the shape of goldenFigures()
// in golden.ts, with the one place Turfer differs on purpose. The figures it
// shows as text (shown) are for the screens of step 3.6; they are no figures
// of packages/core.
import golden from "./golden.json" with { type: "json" };

// Money first. The "cheap" pass costs less than single tickets at 5 rides and
// pays for itself at 6, before its minimum of 10. The artefact cheered at 5
// and 6 but its title still asked for the minimum; Turfer's title says what
// the cheer says. golden.json keeps what the artefact did.
const moneyFirst: Record<number, object> = {
  5: { kind: "cheaper_than_single", ridesToBreakEven: 1 },
  6: { kind: "paid_back" },
  7: { kind: "bonus", bonusRides: 1, profitEuros: 4 },
  8: { kind: "bonus", bonusRides: 2, profitEuros: 6 },
  9: { kind: "bonus", bonusRides: 3, profitEuros: 8 },
};

function turferPayback() {
  const cheap = golden.payback.cheap;
  return {
    ...golden.payback,
    cheap: {
      ...cheap,
      views: cheap.views.map((view) => ({ ...view, stage: moneyFirst[view.rides] ?? view.stage })),
    },
  };
}

export function recordedFigures() {
  const s = golden.statistics;
  return {
    ridesInPass: s.ridesInPass,
    statistics: {
      totals: {
        rides: s.rides,
        timedRides: s.timedRides,
        minutes: s.minutes,
        averageMinutes: s.averageMinutes,
        measuredRides: s.measuredRides,
        km: s.km,
        averageKm: s.averageKm,
        speed: s.speed,
        longest: s.longest,
        farthest: s.farthest,
        delay: s.delay,
      },
      lines: s.lines,
      topLines: s.topLines,
      topStops: s.topStops,
      punctuality: s.punctuality,
      days: s.days,
    },
    payback: turferPayback(),
    milestones: golden.milestones,
    // The artefact cheered in one way; the app's own way must give the same.
    milestonesInTheApp: golden.milestones,
    // One ride that reaches two goals: the artefact cheers the pass that
    // paid for itself before its minimum, and the minimum before single
    // tickets.
    milestonesAtOnce: golden.milestonesAtOnce,
    milestonesAtOnceInTheApp: golden.milestonesAtOnce,
    days: golden.days,
  };
}

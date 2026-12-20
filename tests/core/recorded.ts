// What the artefact computed (golden.json), in the shape of goldenFigures()
// in golden.ts. The figures it shows as text (shown) are for the screens of
// step 3.6; they are no figures of packages/core.
import golden from "./golden.json" with { type: "json" };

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
    payback: golden.payback,
    milestones: golden.milestones,
    days: golden.days,
  };
}

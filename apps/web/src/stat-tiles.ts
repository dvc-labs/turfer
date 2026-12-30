// The tiles of the statistics screen, each a module in one list: an id, a
// label as a key of the translations, and what it shows, worked out from the
// statistics of packages/core. The screen draws the list in this order: the
// ten of the artefact in its order, then those of Turfer itself. A tile more
// or less is one module and one test, without opening the screen. Arranging
// and hiding them per Turfer is step 6.3b; the ids are what it will keep.
import { type Line, type Locale, type Mode, type Ride, type RideStatistics, type Stop, rideStatistics, ridesByMode } from "@turfer/core";
import { type Key, type Translator, formatDistance } from "@turfer/i18n";
import { sign } from "./components/text.ts";
import { tile } from "./components/tile.ts";
import { minutesText } from "./ride-text.ts";

export interface TileFacts {
  t: Translator["t"];
  locale: Locale;
  stats: RideStatistics;
  // The public number of a line, by its id.
  lineName: (lineId: string) => string;
  // Bus or tram, by the id of a line; nothing for a line no longer known.
  lineMode: (lineId: string) => Mode | undefined;
  // The stops of a ride, by its id: the tile names the ride with them.
  rideStops: (rideId: string) => { from: string; to: string } | null;
}

export interface Shown {
  value: string;
  // A line of detail, or the two stops of a ride, with the arrow between.
  detail?: string | { from: string; to: string };
}

export interface StatTile {
  id: string;
  label: Key;
  show: (facts: TileFacts) => Shown;
}

const oneDecimal = (value: number, locale: Locale) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
// Kilometres with one decimal: 18 450 m is 18,5 km, as in the artefact.
const distance = (metres: number, locale: Locale) => formatDistance(metres, locale);

// The rides by bus or by tram, and their share of all rides.
const byMode = (id: string, label: Key, mode: Mode): StatTile => ({
  id,
  label,
  show: ({ t, locale, stats, lineMode }) => {
    if (stats.rides === 0) return { value: t("stats.value.none") };
    const count = ridesByMode(stats, lineMode)[mode];
    return {
      value: new Intl.NumberFormat(locale).format(count),
      detail: t("stats.detail.share", { percent: Math.round((count / stats.rides) * 100) }),
    };
  },
});

export const statTiles: readonly StatTile[] = [
  {
    id: "total-time",
    label: "stats.tile.totalTime",
    show: ({ t, stats }) =>
      stats.time.rides > 0
        ? { value: minutesText(t, stats.time.minutes), detail: t("stats.detail.timed", { count: stats.time.rides, total: stats.rides }) }
        : { value: t("stats.value.none"), detail: t("stats.detail.noTimes") },
  },
  {
    id: "total-distance",
    label: "stats.tile.totalDistance",
    show: ({ t, locale, stats }) =>
      stats.distance.rides > 0
        ? { value: distance(stats.distance.meters, locale), detail: t("stats.detail.measured", { count: stats.distance.rides, total: stats.rides }) }
        : { value: t("stats.value.none"), detail: t("stats.detail.noDistance") },
  },
  {
    id: "average-ride",
    label: "stats.tile.averageRide",
    show: ({ t, locale, stats }) => ({
      value: stats.time.averageMinutes === null ? t("stats.value.none") : minutesText(t, stats.time.averageMinutes),
      ...(stats.distance.averageMeters === null
        ? {}
        : { detail: t("stats.detail.averageDistance", { distance: distance(stats.distance.averageMeters, locale) }) }),
    }),
  },
  {
    id: "longest-ride",
    label: "stats.tile.longestRide",
    show: ({ t, stats, rideStops }) => {
      const stops = stats.longest && rideStops(stats.longest.rideId);
      return stats.longest
        ? { value: minutesText(t, stats.longest.minutes), ...(stops ? { detail: stops } : {}) }
        : { value: t("stats.value.none") };
    },
  },
  {
    id: "farthest-ride",
    label: "stats.tile.farthestRide",
    show: ({ t, locale, stats, rideStops }) => {
      const stops = stats.farthest && rideStops(stats.farthest.rideId);
      return stats.farthest
        ? { value: distance(stats.farthest.meters, locale), ...(stops ? { detail: stops } : {}) }
        : { value: t("stats.value.none") };
    },
  },
  {
    id: "speed",
    label: "stats.tile.speed",
    show: ({ t, stats }) => ({
      value: stats.speed.kmPerHour === null ? t("stats.value.none") : t("stats.value.speed", { speed: Math.round(stats.speed.kmPerHour) }),
      detail: t("stats.detail.speed"),
    }),
  },
  {
    id: "on-time",
    label: "stats.tile.onTime",
    show: ({ t, stats: { delay } }) =>
      delay.onTimeShare === null
        ? { value: t("stats.value.none"), detail: t("stats.detail.noDelays") }
        : {
            value: t("stats.value.percent", { percent: Math.round(delay.onTimeShare * 100) }),
            detail: t("stats.detail.onTime", { count: delay.onTime, total: delay.known }),
          },
  },
  {
    id: "average-delay",
    label: "stats.tile.averageDelay",
    show: ({ t, locale, stats: { delay } }) => {
      if (delay.averageLateMinutes === null || delay.worst === null) {
        return { value: delay.known > 0 ? t("stats.value.noDelay") : t("stats.value.none") };
      }
      const late = { count: delay.late, max: delay.worst.minutes };
      return {
        value: t("stats.value.delay", { minutes: oneDecimal(delay.averageLateMinutes, locale) }),
        detail: delay.late === 1 ? t("stats.detail.late.one", late) : t("stats.detail.late.other", late),
      };
    },
  },
  {
    id: "total-delay",
    label: "stats.tile.totalDelay",
    show: ({ t, locale, stats: { delay } }) =>
      delay.known === 0
        ? { value: t("stats.value.none"), detail: t("stats.detail.noDelays") }
        : {
            value: minutesText(t, delay.lateMinutes),
            detail:
              delay.late > 0 && delay.averageDelayMinutes !== null
                ? t("stats.detail.perRide", { minutes: oneDecimal(delay.averageDelayMinutes, locale) })
                : t("stats.detail.noneLate"),
          },
  },
  {
    id: "top-line",
    label: "stats.tile.topLine",
    show: ({ t, stats, lineName }) => {
      const top = stats.lines[0];
      return top
        ? { value: t("rides.line", { line: lineName(top.lineId) }), detail: t("stats.detail.times", { count: top.rides }) }
        : { value: t("stats.value.none") };
    },
  },
  // Not in the artefact: every line of Turfer is a bus or a tram.
  byMode("by-bus", "stats.tile.byBus", "bus"),
  byMode("by-tram", "stats.tile.byTram", "tram"),
];

// What the tiles need, for these rides of an account: their statistics, and
// the lines and stops of the account by id. Statistieken counts every ride;
// the month beside the rides on a wide screen counts the rides of its month
// with the same rules (wish (d)).
export function tileFacts(
  { t, locale }: { t: Translator["t"]; locale: Locale },
  book: { lines: readonly Line[]; stops: readonly Stop[] },
  rides: readonly Ride[],
): TileFacts {
  const lineOf = (id: string) => book.lines.find((line) => line.id === id);
  const stopName = (id: string) => book.stops.find((stop) => stop.id === id)?.name ?? t("rides.unknown");
  return {
    t,
    locale,
    stats: rideStatistics([...rides]),
    lineName: (id) => lineOf(id)?.public_number ?? t("rides.unknown"),
    lineMode: (id) => lineOf(id)?.mode,
    rideStops: (id) => {
      const ride = rides.find((candidate) => candidate.id === id);
      return ride ? { from: stopName(ride.from_stop_id), to: stopName(ride.to_stop_id) } : null;
    },
  };
}

// A tile as Statistieken shows it: its label, its value, and its detail,
// the two stops of a ride with the arrow between them.
export function statTile(module: StatTile, facts: TileFacts): HTMLElement {
  const { t } = facts;
  const { value, detail } = module.show(facts);
  return tile({
    label: t(module.label),
    value,
    ...(detail === undefined ? {} : { detail: typeof detail === "string" ? detail : [`${detail.from} `, sign("→", t("rides.to")), ` ${detail.to}`] }),
  });
}

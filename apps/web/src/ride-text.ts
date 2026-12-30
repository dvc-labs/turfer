// What the list of rides and the form of a ride both say: a number of rides,
// a number of minutes, a time with a delay, and the friendly window for a
// ride that breaks one of the four rules for rides.
import { type Ride, type RideWrite, firstRideDay, travelMinutes } from "@turfer/core";
import { counted, formatDay, formatDistance } from "@turfer/i18n";
import { type Book, type FailureCode, passName } from "./api.ts";
import type { App } from "./app.ts";
import { badgeFor, lineNumberOf, stopNameOf, stopsBetween } from "./book-text.ts";
import { messageDialog } from "./components/dialog.ts";
import { realTime } from "./components/real-time.ts";

type T = App["t"];

export const ridesText = (t: T, count: number) => counted(t, "count.rides", count);

// The newest ride first: by day, then by departure, then the newer version.
export const latestFirst = (a: Ride, b: Ride) =>
  b.service_date.localeCompare(a.service_date) || (b.planned_departure ?? "").localeCompare(a.planned_departure ?? "") || b.version - a.version;

// The day of a ride as a list shows it, the day of the week above the date,
// as in the prototype: "ma" above "21/12". In another year than this one,
// the year belongs with the day.
export function dayLead(locale: App["locale"], today: string): (day: string) => readonly [string, string] {
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(`${locale}-BE`, { ...options, timeZone: "UTC" });
  const [weekday, date, dated] = [format({ weekday: "short" }), format({ day: "2-digit", month: "2-digit" }), format({ day: "2-digit", month: "2-digit", year: "2-digit" })];
  const atNoon = (day: string) => new Date(`${day}T12:00:00Z`);
  return (day) => [weekday.format(atNoon(day)).replace(".", ""), (day.slice(0, 4) === today.slice(0, 4) ? date : dated).format(atNoon(day))] as const;
}

// 9 min, or 1 u 15 min.
export function minutesText(t: T, total: number): string {
  const minutes = Math.round(total);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? t("duration.hours", { hours, minutes: minutes % 60 }) : t("duration.minutes", { minutes });
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

// A time on the clock some minutes later or earlier: 07:42 and +3 is 07:45.
// It stays a time on the clock, so it wraps at midnight.
export function clockAfter(time: string, minutes: number): string {
  const total = (((minutesOf(time) + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

// The rules for rides, each with its own code and its own words.
const rules = {
  ride_before_first_day: "beforeFirstDay",
  ride_in_future: "inFuture",
  ride_departure_taken: "departureTaken",
  ride_day_full: "dayFull",
} as const;
export type RideRule = keyof typeof rules;

export const rideRuleOf = (code: FailureCode): RideRule | undefined => (code in rules ? (code as RideRule) : undefined);

// Why a ride cannot be kept, in a window to read and close. Never an alert.
export function explainRule({ t, locale }: Pick<App, "t" | "locale">, rule: RideRule): Promise<void> {
  const key = rules[rule];
  return messageDialog({
    title: t(`rides.refused.${key}.title`),
    text: t(`rides.refused.${key}.text`, { day: formatDay(firstRideDay, locale) }),
    close: t("rides.refused.close"),
  });
}

// What a write of a ride holds, taken from the ride as the server gave it.
export const rideValues = (ride: Ride): Omit<RideWrite, "base_version"> => ({
  service_date: ride.service_date,
  line_id: ride.line_id,
  route_id: ride.route_id,
  from_stop_id: ride.from_stop_id,
  to_stop_id: ride.to_stop_id,
  planned_departure: ride.planned_departure,
  planned_arrival: ride.planned_arrival,
  departure_delay_min: ride.departure_delay_min,
  arrival_delay_min: ride.arrival_delay_min,
  distance_m: ride.distance_m,
  detour: ride.detour,
  vehicle_number: ride.vehicle_number,
  wallet_item_id: ride.wallet_item_id,
  note: ride.note,
});

// A ride as the list of rides shows it, wherever a ride is shown: its line in
// its colour, and its stops with the arrow between them, said as a word.
export function rideTitle(t: T, { line, colour, from, to }: { line: string; colour: string | undefined; from: string; to: string }): (Node | string)[] {
  return [badgeFor(t, line, colour), " ", ...stopsBetween(t, from, to)];
}

type RideFacts = Pick<
  Ride,
  "service_date" | "planned_departure" | "planned_arrival" | "departure_delay_min" | "arrival_delay_min" | "distance_m" | "detour" | "vehicle_number" | "note"
>;

// One fact of a ride: words, or words with a part in them, such as a real
// time in colour.
export type Fact = string | (Node | string)[];

// A delay in words, for a screen reader: "4 minuten te laat".
const delayWords = (t: T, delay: number): string => {
  const count = Math.abs(delay);
  return counted(t, delay > 0 ? "rides.lateBy" : "rides.earlyBy", count);
};

// The words of a sentence with parts put in at its places, such as the real
// times in "echt {{from}} tot {{to}}": the order of the words stays the one
// of the language.
function withParts(t: T, key: "rides.real", parts: Record<"from" | "to", Node | string>): (Node | string)[] {
  const mark = (name: string) => `\uE000${name}\uE000`;
  return t(key, { from: mark("from"), to: mark("to") })
    .split("\uE000")
    .filter((piece) => piece !== "")
    .map((piece) => (piece === "from" || piece === "to" ? parts[piece] : piece));
}

// What else a ride holds, in the words of the list of rides: its times, the
// real times when it was late or early, its minutes, its distance or detour,
// its product, its vehicle and its note. A real time that differs from the
// plan is red when late and blue when early, with its delay, as in the
// artefact (L9 of the UI review of 3.9a).
export function rideFacts({ t, locale }: Pick<App, "t" | "locale">, ride: RideFacts, product?: string): Fact[] {
  const { planned_departure: departure, planned_arrival: arrival, departure_delay_min: late, arrival_delay_min: lateIn } = ride;
  const minutes = travelMinutes(ride);
  const delayed = (late ?? 0) !== 0 || (lateIn ?? 0) !== 0;
  // A delay that is not known is not a delay of 0: the real time on that
  // side is not known either, and is never shown as the planned one.
  const real = (time: string | null, delay: number | null): Node | string =>
    time === null || delay === null ? t("rides.unknown") : realTime({ time: clockAfter(time, delay), delay, said: delayWords(t, delay) });
  const distance = ride.distance_m === null ? null : formatDistance(ride.distance_m, locale);
  return [
    departure !== null || arrival !== null ? t("rides.times", { from: departure ?? t("rides.unknown"), to: arrival ?? t("rides.unknown") }) : null,
    delayed ? withParts(t, "rides.real", { from: real(departure, late), to: real(arrival, lateIn) }) : null,
    minutes === null ? null : minutesText(t, minutes),
    distance !== null && ride.detour ? t("rides.detourDistance", { distance }) : distance,
    distance === null && ride.detour ? t("rides.detour") : null,
    product ?? null,
    ride.vehicle_number === null ? null : t("rides.vehicle", { number: ride.vehicle_number }),
    ride.note,
  ].filter((part): part is Fact => part !== null);
}

// The facts as one line of detail, with a dot between two of them.
export function factsLine(facts: readonly Fact[]): (Node | string)[] {
  return facts.flatMap((fact, at) => [...(at > 0 ? [" · "] : []), ...(typeof fact === "string" ? [fact] : fact)]);
}

// A ride of the book as every list shows it: its title, and in one line its
// times, minutes, distance, product, vehicle and note. The list of rides,
// the screen of a stop and the preview of an import show a ride alike. A
// ride keeps the product it was logged with, also once that is wiped. The
// book is the copy the list holds: a copy per ride made a long list slow
// (review of CodeRabbit on turfer#105).
export function rideSummary(
  app: Pick<App, "t" | "locale" | "client">,
  book: Pick<Book, "lines" | "stops" | "colours">,
  ride: Ride,
): { title: (Node | string)[]; facts: Fact[] } {
  const { t, client } = app;
  const product = ride.wallet_item_id === null ? undefined : passName(client.product(ride.wallet_item_id));
  return {
    title: rideTitle(t, { line: lineNumberOf(t, book, ride.line_id), colour: book.colours.get(ride.line_id), from: stopNameOf(t, book, ride.from_stop_id), to: stopNameOf(t, book, ride.to_stop_id) }),
    facts: rideFacts(app, ride, product),
  };
}

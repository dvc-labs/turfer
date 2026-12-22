// What the list of rides and the form of a ride both say: a number of rides,
// a number of minutes, a time with a delay, and the friendly window for a
// ride that breaks one of the four rules for rides.
import { type Ride, type RideWrite, firstRideDay } from "@turfer/core";
import { formatDay } from "@turfer/i18n";
import type { FailureCode } from "./api.ts";
import type { App } from "./app.ts";
import { messageDialog } from "./components/dialog.ts";

type T = App["t"];

export const ridesText = (t: T, count: number) => (count === 1 ? t("rides.count.one", { count }) : t("rides.count.other", { count }));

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

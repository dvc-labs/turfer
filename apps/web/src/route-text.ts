// How a route is said, the same on the list of routes, in the route maker
// and beside the ride form: how many stops, and its distance and duration
// when every segment knows them. Where a segment misses one, it says how
// many still miss it: never the sum of a part, which would look like the
// whole (api/client.md, part 4).
import type { Locale, Stretch } from "@turfer/core";
import { formatDistance } from "@turfer/i18n";
import type { App } from "./app.ts";
import { minutesText } from "./ride-text.ts";

type T = App["t"];
type Counted =
  | "routes.count"
  | "routes.stops"
  | "routes.withoutDistance"
  | "routes.withoutDuration"
  | "routes.loose.inRides"
  | "routes.loose.stop.segmentsUnsure"
  | "routes.loose.stop.segmentsLost";

// One or more: "1 halte", "3 haltes".
export const counted = (t: T, key: Counted, count: number): string => t(`${key}.${count === 1 ? "one" : "other"}`, { count });

// Seconds as minutes, where nought is less than a minute.
export const durationText = (t: T, seconds: number): string => (seconds === 0 ? t("routes.underAMinute") : minutesText(t, seconds / 60));

export function routeFacts(t: T, locale: Locale, stops: number, stretch: Stretch): string {
  const parts = [counted(t, "routes.stops", stops)];
  if (stretch.parts > 0) {
    parts.push(
      stretch.distance_m === null ? counted(t, "routes.withoutDistance", stretch.withoutDistance.length) : formatDistance(stretch.distance_m, locale),
      stretch.duration_s === null ? counted(t, "routes.withoutDuration", stretch.withoutDuration.length) : durationText(t, stretch.duration_s),
    );
  }
  return parts.join(" · ");
}

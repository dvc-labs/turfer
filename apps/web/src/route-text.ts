// How a route is said, the same on the list of routes, in the route maker
// and beside the ride form: how many stops, and its distance and duration
// when every segment knows them. Where a segment misses one, it says how
// many still miss it: never the sum of a part, which would look like the
// whole (api/client.md, part 4).
import type { Locale, Route, Stretch } from "@turfer/core";
import { formatDistance } from "@turfer/i18n";
import type { Book } from "./api.ts";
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

// The order of the routes on their screen: by the number of their line, then
// by the name of their first stop. The ride form offers the stops of a line
// in the order of the route that comes first here, so that its lists do not
// jump when a route is changed (lineStops in packages/core).
export function routeOrder(book: Pick<Book, "lines" | "stops">, locale: Locale): (a: Route, b: Route) => number {
  const numberOf = (route: Route) => book.lines.find((line) => line.id === route.line_id)?.public_number ?? "";
  const firstStop = (route: Route) => book.stops.find((stop) => stop.id === route.stop_ids[0])?.name ?? "";
  return (a, b) => numberOf(a).localeCompare(numberOf(b), locale, { numeric: true }) || firstStop(a).localeCompare(firstStop(b), locale) || a.id.localeCompare(b.id);
}

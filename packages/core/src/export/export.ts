// The export of an account: what it has now, in the format of format.ts.
// Wiped rows stay out. A ride keeps its route and its product only while they
// exist: the file then holds no row that points at something it lacks.
// The rows come in a fixed order, so the same account gives the same file.
import { lineKey } from "../network/lines.ts";
import { stopPair } from "../network/segments.ts";
import { stopKey } from "../network/stops.ts";
import type { LineColor } from "../schemas/line-color.ts";
import type { Line } from "../schemas/line.ts";
import type { Ride } from "../schemas/ride.ts";
import type { Route } from "../schemas/route.ts";
import type { Segment } from "../schemas/segment.ts";
import type { Stop } from "../schemas/stop.ts";
import type { WalletItem } from "../schemas/wallet.ts";
import { type ExportFile, exportFormat, exportVersion } from "./format.ts";

// Everything an account has of its own, as /v1/changes gives it from the
// start: wiped rows too, as tombstones.
export interface AccountRows {
  lines: Line[];
  stops: Stop[];
  routes: Route[];
  segments: Segment[];
  line_colors: LineColor[];
  wallet: WalletItem[];
  rides: Ride[];
}

const byText =
  <T>(...keys: ((row: T) => string)[]) =>
  (a: T, b: T): number => {
    for (const key of keys) {
      const [x, y] = [key(a), key(b)];
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  };

const live = <R extends { deleted: boolean }>(rows: readonly R[]) => rows.filter((row) => !row.deleted);

// A ride without a departure comes after those with one on its day.
export const rideOrder = byText<Pick<Ride, "service_date" | "planned_departure" | "id">>(
  (ride) => ride.service_date,
  (ride) => ride.planned_departure ?? "~",
  (ride) => ride.id,
);

export function exportOf(account: AccountRows): ExportFile {
  const lines = live(account.lines).sort(byText((line) => lineKey(line.public_number), (line) => line.mode, (line) => line.id));
  const colours = new Map(live(account.line_colors).map((colour) => [colour.line_id, colour.color]));
  const routes = live(account.routes).sort(byText((route) => route.id));
  const routeIds = new Set(routes.map((route) => route.id));
  const wallet = live(account.wallet).sort(byText((item) => item.id));
  const walletIds = new Set(wallet.map((item) => item.id));

  return {
    format: exportFormat,
    version: exportVersion,
    lines: lines.map(({ id, public_number, mode }) => ({ id, public_number, mode, color: colours.get(id) ?? null })),
    stops: live(account.stops)
      .sort(byText<Stop>(stopKey, (stop) => stop.id))
      .map(({ id, name, municipality }) => ({ id, name, municipality })),
    routes: routes.map(({ id, line_id, stop_ids }) => ({ id, line_id, stop_ids })),
    segments: live(account.segments)
      .map(({ stop_a_id, stop_b_id, distance_m, duration_s }) => {
        const [a, b] = stopPair(stop_a_id, stop_b_id);
        return { stop_a_id: a, stop_b_id: b, distance_m, duration_s };
      })
      .sort(byText((segment) => segment.stop_a_id, (segment) => segment.stop_b_id)),
    wallet: wallet.map(({ id, kind, name, price_cents, first_day, last_day, minimum_rides }) => ({
      id,
      kind,
      name,
      price_cents,
      first_day,
      last_day,
      minimum_rides,
    })),
    rides: live(account.rides)
      .sort(rideOrder)
      .map((ride) => ({
        id: ride.id,
        service_date: ride.service_date,
        line_id: ride.line_id,
        route_id: ride.route_id !== null && routeIds.has(ride.route_id) ? ride.route_id : null,
        from_stop_id: ride.from_stop_id,
        to_stop_id: ride.to_stop_id,
        planned_departure: ride.planned_departure,
        planned_arrival: ride.planned_arrival,
        departure_delay_min: ride.departure_delay_min,
        arrival_delay_min: ride.arrival_delay_min,
        distance_m: ride.distance_m,
        distance_source: ride.distance_source,
        detour: ride.detour,
        vehicle_number: ride.vehicle_number,
        wallet_item_id: ride.wallet_item_id !== null && walletIds.has(ride.wallet_item_id) ? ride.wallet_item_id : null,
        note: ride.note,
        note_unreadable: ride.note_unreadable,
      })),
  };
}

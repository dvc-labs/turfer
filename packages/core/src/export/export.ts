// The export of an account: what it has now, in the format of format.ts.
// Wiped rows stay out. A ride keeps its route and its product only while they
// exist: the file then holds no row that points at something it lacks.
// The rows come in a fixed order, so the same account gives the same file.
//
// A row that points at something the account does not have at all, not even
// as a tombstone, is something this format cannot hold yet: a line or stop of
// the catalogue (step 5.1), or a product that is no own pass (step 5.9).
// Then the export refuses, loudly, rather than hand out a backup that is
// unreadable or quietly misses it: the step that brings it moves the format
// to a new version.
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
import { type ExportFile, exportFormat, exportVersion, readExport } from "./format.ts";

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

// The rows that are not wiped.
export const live = <R extends { deleted: boolean }>(rows: readonly R[]) => rows.filter((row) => !row.deleted);

export class ExportImpossible extends Error {
  constructor(what: string) {
    super(`The export format cannot hold ${what}`);
    this.name = "ExportImpossible";
  }
}

// A ride without a departure comes after those with one on its day.
export const rideOrder = byText<Pick<Ride, "service_date" | "planned_departure" | "id">>(
  (ride) => ride.service_date,
  (ride) => ride.planned_departure ?? "~",
  (ride) => ride.id,
);

export function exportOf(account: AccountRows): ExportFile {
  const lines = live(account.lines).sort(byText((line) => lineKey(line.public_number), (line) => line.mode, (line) => line.id));
  const routes = live(account.routes).sort(byText((route) => route.id));
  const wallet = live(account.wallet).sort(byText((item) => item.id));
  // Live, wiped, or unknown to the account.
  const known = (rows: readonly { id: string; deleted: boolean }[]) => {
    const byId = new Map(rows.map((row) => [row.id, row.deleted]));
    return (id: string) => (byId.get(id) === false ? "live" : byId.has(id) ? "wiped" : "unknown");
  };
  const lineIs = known(account.lines);
  const stopIs = known(account.stops);
  const routeIs = known(account.routes);
  const productIs = known(account.wallet);
  const require = (live: boolean, what: string) => {
    if (!live) throw new ExportImpossible(what);
  };
  // A wiped route or product under a ride is left out; one the account never
  // had is something the format lacks.
  const keptIf = (id: string | null, is: (id: string) => string, what: string) => {
    if (id === null) return null;
    require(is(id) !== "unknown", what);
    return is(id) === "live" ? id : null;
  };
  const colours = new Map<string, string>();
  for (const colour of live(account.line_colors)) {
    require(lineIs(colour.line_id) !== "unknown", "the colour of a line it lacks");
    colours.set(colour.line_id, colour.color);
  }
  for (const route of routes) {
    require(lineIs(route.line_id) === "live" && route.stop_ids.every((stop) => stopIs(stop) === "live"), "a route on a line or stop it lacks");
  }
  const segments = live(account.segments);
  for (const segment of segments) {
    require(stopIs(segment.stop_a_id) === "live" && stopIs(segment.stop_b_id) === "live", "a segment of a stop it lacks");
  }
  const rides = live(account.rides).sort(rideOrder);
  for (const ride of rides) {
    require([lineIs(ride.line_id), stopIs(ride.from_stop_id), stopIs(ride.to_stop_id)].every((is) => is === "live"), "a ride on a line or stop it lacks");
  }

  const file: ExportFile = {
    format: exportFormat,
    version: exportVersion,
    lines: lines.map(({ id, public_number, mode }) => ({ id, public_number, mode, color: colours.get(id) ?? null })),
    stops: live(account.stops)
      .sort(byText<Stop>(stopKey, (stop) => stop.id))
      .map(({ id, name, municipality }) => ({ id, name, municipality })),
    routes: routes.map(({ id, line_id, stop_ids }) => ({ id, line_id, stop_ids })),
    segments: segments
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
    rides: rides.map((ride) => ({
      id: ride.id,
      service_date: ride.service_date,
      line_id: ride.line_id,
      route_id: keptIf(ride.route_id, routeIs, "the route of a ride"),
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
      wallet_item_id: keptIf(ride.wallet_item_id, productIs, "the product of a ride"),
      note: ride.note,
      note_unreadable: ride.note_unreadable,
    })),
  };
  // What this Turfer writes, it reads again: a rule of the API that grew
  // looser than version 1 shows here, before anyone keeps such a file.
  if (!readExport(JSON.parse(JSON.stringify(file))).ok) throw new ExportImpossible("what it would read again");
  return file;
}

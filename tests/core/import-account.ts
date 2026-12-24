// An account as the server holds it, for the tests of the export and the
// import, with what a plan writes laid on it the way the server would: each
// write the next version, a write on a tombstone brings the row back. The
// real server does the same through its own routes: see the database tests.
import {
  type AccountRows,
  type ExportFile,
  type ImportPlan,
  type ImportRules,
  type Line,
  type LineColor,
  type Ride,
  type Route,
  type Segment,
  type Stop,
  type WalletItem,
  readExport,
  stopPair,
} from "@turfer/core";
import { readFileSync } from "node:fs";

// The day the tests run on, in Brussels.
export const today = "2026-12-21";

// The defaults of the server's settings.
export const rules: ImportRules = {
  today,
  rides_per_day: 10,
  own_lines: 30,
  own_stops: 300,
  own_routes: 10,
  own_segments: 300,
  stops_per_route: 60,
};

export const fileId = (n: number) => `0190c8a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
export const accountId = (n: number) => `0190c8a0-0000-7000-a000-${String(n).padStart(12, "0")}`;

// New ids as the server makes them, one after the other.
export function idMaker(): () => string {
  let n = 0;
  return () => `0190c8a0-0000-7000-b000-${String(++n).padStart(12, "0")}`;
}

// The file of version 1 that a Turfer may still have. It never changes.
export const frozenPath = new URL("./export-v1.json", import.meta.url);
export const frozenText = () => readFileSync(frozenPath, "utf8");

export function frozenFile(): ExportFile {
  const reading = readExport(JSON.parse(frozenText()));
  if (!reading.ok) throw new Error(`the frozen file is not read: ${reading.reason}`);
  return reading.file;
}

export const emptyAccount = (): AccountRows => ({ lines: [], stops: [], routes: [], segments: [], line_colors: [], wallet: [], rides: [] });

export const lineRow = (n: number, public_number: string, mode: Line["mode"] = "bus", values: Partial<Line> = {}): Line => ({
  id: accountId(n),
  public_number,
  mode,
  version: 1,
  deleted: false,
  ...values,
});
export const stopRow = (n: number, name: string, municipality: string | null = null, values: Partial<Stop> = {}): Stop => ({
  id: accountId(n),
  name,
  municipality,
  version: 1,
  deleted: false,
  ...values,
});
export const routeRow = (n: number, line_id: string, stop_ids: string[], values: Partial<Route> = {}): Route => ({
  id: accountId(n),
  line_id,
  stop_ids,
  version: 1,
  deleted: false,
  ...values,
});
export const segmentRow = (a: string, b: string, distance_m: number | null, duration_s: number | null, values: Partial<Segment> = {}): Segment => {
  const [stop_a_id, stop_b_id] = stopPair(a, b);
  return { stop_a_id, stop_b_id, distance_m, duration_s, version: 1, deleted: false, ...values };
};
export const colourRow = (line_id: string, color: string, values: Partial<LineColor> = {}): LineColor => ({
  line_id,
  color,
  version: 1,
  deleted: false,
  ...values,
});
export const walletRow = (n: number, values: Partial<WalletItem> = {}): WalletItem => ({
  id: accountId(n),
  kind: "own",
  name: "Testpas",
  price_cents: 3100,
  first_day: "2026-12-01",
  last_day: "2026-12-31",
  minimum_rides: 10,
  version: 1,
  deleted: false,
  ...values,
});
export const rideRow = (n: number, values: Partial<Ride> & Pick<Ride, "line_id" | "from_stop_id" | "to_stop_id">): Ride => ({
  id: accountId(n),
  service_date: "2026-12-02",
  route_id: null,
  planned_departure: "07:42",
  planned_arrival: "07:51",
  departure_delay_min: null,
  arrival_delay_min: null,
  distance_m: 2100,
  distance_source: "manual",
  detour: false,
  vehicle_number: null,
  wallet_item_id: null,
  note: null,
  note_unreadable: false,
  version: 1,
  deleted: false,
  ...values,
});

// What the account holds once the server wrote the plan. Every write gets the
// next version, as on the server's one clock.
export function applied(account: AccountRows, plan: ImportPlan): AccountRows {
  let version = Math.max(
    0,
    ...[account.lines, account.stops, account.routes, account.segments, account.line_colors, account.wallet, account.rides].flat().map((row) => row.version),
  );
  const next = () => ++version;
  const put = <R extends { version: number }>(rows: R[], same: (row: R) => boolean, base: number, row: Omit<R, "version">): R[] => {
    const known = rows.find(same);
    if ((known?.version ?? 0) !== base) throw new Error(`a write on version ${String(base)} meets version ${String(known?.version ?? 0)}`);
    const written = { ...row, version: next() } as R;
    return known ? rows.map((other) => (same(other) ? written : other)) : [...rows, written];
  };

  let { lines, stops, routes, segments, line_colors, rides } = account;
  for (const { id, write } of plan.lines) {
    const { base_version, ...values } = write;
    lines = put(lines, (row) => row.id === id, base_version, { id, ...values, deleted: false });
  }
  for (const { id, write } of plan.stops) {
    const { base_version, ...values } = write;
    stops = put(stops, (row) => row.id === id, base_version, { id, ...values, deleted: false });
  }
  for (const { line_id, write } of plan.line_colors) {
    line_colors = put(line_colors, (row) => row.line_id === line_id, write.base_version, { line_id, color: write.color, deleted: false });
  }
  for (const { id, write } of plan.routes) {
    const { base_version, ...values } = write;
    routes = put(routes, (row) => row.id === id, base_version, { id, ...values, deleted: false });
  }
  for (const { stop_a_id, stop_b_id, write } of plan.segments) {
    const { base_version, ...values } = write;
    const [a, b] = stopPair(stop_a_id, stop_b_id);
    segments = put(segments, (row) => row.stop_a_id === a && row.stop_b_id === b, base_version, { stop_a_id: a, stop_b_id: b, ...values, deleted: false });
  }
  for (const { id, write } of plan.rides) {
    const { base_version, ...values } = write;
    const distance_source = values.distance_m === null ? null : "manual";
    rides = put(rides, (row) => row.id === id, base_version, { id, ...values, distance_source, note_unreadable: false, deleted: false });
  }
  return { lines, stops, routes, segments, line_colors, wallet: account.wallet, rides };
}

// How many writes a plan holds, of every kind together.
export const writesOf = (plan: ImportPlan) =>
  plan.lines.length + plan.stops.length + plan.line_colors.length + plan.routes.length + plan.segments.length + plan.rides.length;

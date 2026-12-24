// The export format of Turfer: the lines, stops, routes, segments, rides and
// wallet of an account in one JSON file, which a Turfer keeps and imports
// again, into the same account or another one. Settings and age groups are
// not in it (Beslissingen, 2026-12-24).
// The file carries a version number, so that an export of an older Turfer is
// still read: a new version adds a schema below and an upgrade from the
// version before, and the file of version 1 in the tests never changes.
//
// The ids in a file only tie its rows together: a ride points at a line of
// the same file. An import gives every new row an id of its own.
import { z } from "zod";
// Sets zod to jitless before this module makes a schema (core-schemas.test.ts).
import "../schemas/common.ts";
import { pairKey } from "../network/segments.ts";

export const exportFormat = "turfer";
// The version this Turfer writes. It reads every version up to this one.
export const exportVersion = 1;

// Version 1, frozen: its own rules, written out here, and not those of the
// API. A rule of the API may change later; a file of version 1 that someone
// kept must still read the same. The limits are those of the API when
// version 1 was made (step 3.8).
const IdV1 = z.uuid().toLowerCase();
const DayV1 = z.iso.date();
const TimeV1 = z.iso.time({ precision: -1 });
// Postgres stores no NUL in text: a file that holds one could never be
// written, so it is damaged.
const textV1 = (most: number) =>
  z
    .string()
    .min(1)
    .max(most)
    .refine((value) => !value.includes("\u0000"));
// A name of a stop or a municipality: with a letter or a digit in it.
const nameV1 = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((value) => /[\p{L}\p{N}]/u.test(value) && !value.includes("\u0000"));

// When two stops of a file of version 1 are one stop: their names without
// capitals, accents, spaces and punctuation, as nameKey had it then.
const keyV1 = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const ExportLineV1 = z.object({
  id: IdV1,
  public_number: z
    .string()
    .trim()
    .min(1)
    .max(12)
    .refine((value) => !value.includes("\u0000")),
  mode: z.enum(["bus", "tram"]),
  // The colour the Turfer gave the line, if any.
  color: z
    .string()
    .regex(/^#[0-9A-F]{6}$/)
    .nullable(),
});

const ExportStopV1 = z.object({ id: IdV1, name: nameV1, municipality: nameV1.nullable() });

const ExportRouteV1 = z.object({
  id: IdV1,
  line_id: IdV1,
  stop_ids: z
    .array(IdV1)
    .min(1)
    .max(200)
    .refine((ids) => new Set(ids).size === ids.length),
});

const ExportSegmentV1 = z
  .object({
    stop_a_id: IdV1,
    stop_b_id: IdV1,
    distance_m: z.int().positive().max(200_000).nullable(),
    duration_s: z.int().min(0).max(14_400).nullable(),
  })
  .refine((segment) => segment.stop_a_id !== segment.stop_b_id && (segment.distance_m !== null || segment.duration_s !== null));

// The wallet is in the file, so that it is whole; the import reads it from
// step 5.9 on, when the web app writes the wallet.
const ExportWalletItemV1 = z
  .object({
    id: IdV1,
    kind: z.literal("own"),
    name: textV1(60),
    price_cents: z.int().min(0).max(1_000_000),
    first_day: DayV1,
    last_day: DayV1,
    minimum_rides: z.int().min(1).max(40),
  })
  .refine((item) => item.last_day >= item.first_day);

const delayV1 = z.int().min(-1440).max(1440).nullable();

// A ride as the account holds it. Any day: the import leaves out a ride
// before the first day of Turfer, and says how many. A note the server
// could not open is null, with note_unreadable.
const ExportRideV1 = z
  .object({
    id: IdV1,
    service_date: DayV1,
    line_id: IdV1,
    route_id: IdV1.nullable(),
    from_stop_id: IdV1,
    to_stop_id: IdV1,
    planned_departure: TimeV1.nullable(),
    planned_arrival: TimeV1.nullable(),
    departure_delay_min: delayV1,
    arrival_delay_min: delayV1,
    distance_m: z.int().positive().max(1_000_000).nullable(),
    distance_source: z.enum(["catalogue", "manual"]).nullable(),
    detour: z.boolean(),
    vehicle_number: textV1(20).nullable(),
    wallet_item_id: IdV1.nullable(),
    // A note is stored sealed, so Postgres never sees a NUL in it: an
    // account can hold one, and its export must read again.
    note: z.string().min(1).max(30).nullable(),
    note_unreadable: z.boolean(),
  })
  .refine((ride) => ride.from_stop_id !== ride.to_stop_id);

// A list of at most this many rows of one kind: more than any account may
// have, and a bound on the work an import asks.
const most = 100_000;

const ExportV1Shape = z.object({
  format: z.literal(exportFormat),
  version: z.literal(1),
  lines: z.array(ExportLineV1).max(most),
  stops: z.array(ExportStopV1).max(most),
  routes: z.array(ExportRouteV1).max(most),
  segments: z.array(ExportSegmentV1).max(most),
  wallet: z.array(ExportWalletItemV1).max(most),
  rides: z.array(ExportRideV1).max(most),
});

const unique = (values: readonly string[]) => new Set(values).size === values.length;

// What no account can hold: a file that holds it is damaged, and refused
// whole rather than read in part.
function holdsTogether(file: z.infer<typeof ExportV1Shape>): boolean {
  const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id);
  if (![file.lines, file.stops, file.routes, file.wallet, file.rides].every((rows) => unique(ids(rows)))) return false;

  const lines = new Set(ids(file.lines));
  const stops = new Set(ids(file.stops));
  const routeLines = new Map(file.routes.map((route) => [route.id, route.line_id]));
  const wallet = new Set(ids(file.wallet));

  // Two stops that are one stop: the API makes no second one.
  if (!unique(file.stops.map((stop) => `${keyV1(stop.name)}\n${keyV1(stop.municipality ?? "")}`))) return false;
  // One segment per pair of stops, in either order.
  if (!unique(file.segments.map((segment) => pairKey(segment.stop_a_id, segment.stop_b_id)))) return false;
  if (!file.segments.every((segment) => stops.has(segment.stop_a_id) && stops.has(segment.stop_b_id))) return false;
  if (!file.routes.every((route) => lines.has(route.line_id) && route.stop_ids.every((stop) => stops.has(stop)))) return false;

  const pointsRight = (ride: (typeof file.rides)[number]) =>
    lines.has(ride.line_id) &&
    stops.has(ride.from_stop_id) &&
    stops.has(ride.to_stop_id) &&
    // A ride's route is a route of its own line, as the database holds it.
    (ride.route_id === null || routeLines.get(ride.route_id) === ride.line_id) &&
    (ride.wallet_item_id === null || wallet.has(ride.wallet_item_id));
  if (!file.rides.every(pointsRight)) return false;
  // Two rides of one account never leave at the same time on the same day.
  const departures = file.rides.filter((ride) => ride.planned_departure !== null).map((ride) => `${ride.service_date} ${ride.planned_departure!}`);
  return unique(departures);
}

const ExportV1 = ExportV1Shape.refine(holdsTogether);

export type ExportFile = z.infer<typeof ExportV1>;
export type ExportLine = ExportFile["lines"][number];
export type ExportStop = ExportFile["stops"][number];
export type ExportRoute = ExportFile["routes"][number];
export type ExportSegment = ExportFile["segments"][number];
export type ExportWalletItem = ExportFile["wallet"][number];
export type ExportRide = ExportFile["rides"][number];

const rowsV1 = {
  lines: ExportLineV1,
  stops: ExportStopV1,
  routes: ExportRouteV1,
  segments: ExportSegmentV1,
  wallet: ExportWalletItemV1,
  rides: ExportRideV1,
} as const;

// A file of version 1, row by row, and done at the first row that breaks a
// rule. zod lists every broken field of every row: for 100,000 broken rows
// that filled the memory of the server (review of pull request 2).
function readV1(value: Record<string, unknown>): ExportFile | null {
  const rows: Record<string, unknown[]> = {};
  for (const [kind, schema] of Object.entries(rowsV1)) {
    const given = value[kind];
    if (!Array.isArray(given) || given.length > most) return null;
    const read: unknown[] = [];
    for (let at = 0; at < given.length; at++) {
      const row = schema.safeParse(given[at]);
      if (!row.success) return null;
      read.push(row.data);
    }
    rows[kind] = read;
  }
  const file = { format: exportFormat, version: 1, ...rows } as ExportFile;
  return holdsTogether(file) ? file : null;
}

// Each version that this Turfer reads, as a file of the version it writes now.
// A version 2 adds `2: readV2` and turns this one into readV1 followed by its
// upgrade to version 2.
const readers: Record<number, (value: Record<string, unknown>) => ExportFile | null> = { 1: readV1 };

// The schema of the version this Turfer writes, for the answer of the API.
export const ExportFile = ExportV1;

export type ExportReading =
  | { ok: true; file: ExportFile }
  // not_turfer: no export of Turfer at all, such as the backup of another
  // app; newer: an export of a newer Turfer than this one; damaged: an export
  // of Turfer that breaks its own rules, or a file cut off.
  | { ok: false; reason: "not_turfer" | "newer" | "damaged" };

export function readExport(value: unknown): ExportReading {
  if (typeof value !== "object" || value === null || !("format" in value) || value.format !== exportFormat) {
    return { ok: false, reason: "not_turfer" };
  }
  const version = "version" in value ? value.version : undefined;
  if (typeof version !== "number" || !Number.isInteger(version)) return { ok: false, reason: "damaged" };
  if (version > exportVersion) return { ok: false, reason: "newer" };
  // A version below 1 has no reader. A file with a great many broken rows
  // can make zod run out of stack while it lists them: damaged as well.
  let file: ExportFile | null;
  try {
    file = readers[version]?.(value) ?? null;
  } catch {
    return { ok: false, reason: "damaged" };
  }
  return file ? { ok: true, file } : { ok: false, reason: "damaged" };
}

// The text of a file someone picked: JSON that cannot be read is damaged.
export function parseExport(text: string): ExportReading {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, reason: "damaged" };
  }
  return readExport(value);
}

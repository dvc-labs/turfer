// The export format of Turfer: everything of an account in one JSON file that
// a Turfer keeps and imports again, into the same account or another one.
// The file carries a version number, so that an export of an older Turfer is
// still read: a new version adds a schema below and an upgrade from the
// version before, and the file of version 1 in the tests never changes.
//
// The ids in a file only tie its rows together: a ride points at a line of
// the same file. An import gives every new row an id of its own.
import { z } from "zod";
import { stopKey } from "../network/stops.ts";
import { stopPair } from "../network/segments.ts";
import { Day, Uuid } from "../schemas/common.ts";
import { HexColor } from "../schemas/line-color.ts";
import { Line } from "../schemas/line.ts";
import { Ride } from "../schemas/ride.ts";
import { RouteWrite } from "../schemas/route.ts";
import { Segment } from "../schemas/segment.ts";
import { Stop } from "../schemas/stop.ts";
import { WalletItem } from "../schemas/wallet.ts";

export const exportFormat = "turfer";
// The version this Turfer writes. It reads every version up to this one.
export const exportVersion = 1;

const ExportLineV1 = Line.pick({ id: true, public_number: true, mode: true }).extend({
  // The colour the Turfer gave the line, if any.
  color: HexColor.nullable(),
});

const ExportStopV1 = Stop.pick({ id: true, name: true, municipality: true });

const ExportRouteV1 = z.object({ id: Uuid, line_id: Uuid, stop_ids: RouteWrite.shape.stop_ids });

const ExportSegmentV1 = Segment.pick({ stop_a_id: true, stop_b_id: true, distance_m: true, duration_s: true }).refine(
  (segment) => segment.stop_a_id !== segment.stop_b_id && (segment.distance_m !== null || segment.duration_s !== null),
);

// The wallet is in the file, so that it is whole; the import reads it from
// step 5.9 on, when the web app writes the wallet.
const ExportWalletItemV1 = WalletItem.omit({ version: true, deleted: true }).refine((item) => item.last_day >= item.first_day);

// A ride as the account holds it. Any day: the import leaves out a ride
// before the first day of Turfer, and says how many.
const ExportRideV1 = Ride.omit({ version: true, deleted: true })
  .extend({ service_date: Day })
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
  if (!unique(file.stops.map(stopKey))) return false;
  // One segment per pair of stops, in either order.
  if (!unique(file.segments.map((segment) => stopPair(segment.stop_a_id, segment.stop_b_id).join(" ")))) return false;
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

// Each version that this Turfer reads, as a file of the version it writes now.
// A version 2 adds `2: (value) => ExportV2.safeParse(value)` and turns this
// one into a parse of version 1 followed by its upgrade to version 2.
const readers: Record<number, (value: unknown) => ExportFile | null> = {
  1: (value) => {
    const parsed = ExportV1.safeParse(value);
    return parsed.success ? parsed.data : null;
  },
};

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
  // A version below 1 has no reader.
  const file = readers[version]?.(value) ?? null;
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

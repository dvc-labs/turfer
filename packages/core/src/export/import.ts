// The import: what an export file adds to an account, as a plan of writes that
// the server makes in one transaction. The same plan gives the preview, so the
// Turfer sees beforehand what the import will do.
//
// An import only adds. A row of the file is found in the account first by its
// id (an export of this same account), then by what it is: a line by its
// number and mode, a stop by its name and municipality (stopKey), a route by
// its line and stops, a segment by its pair of stops, a ride by its day and
// departure. What is found stays as the account has it; what is not found is
// made with an id of its own. A name that fits more than one row is never
// guessed: what needs it is left out and counted as unclear.
//
// The one exception is a ride at a departure the account has already, as a
// different ride: two rides never leave at one time on one day. The preview
// lists each, and the Turfer chooses which ride to keep. Without a choice the
// account's ride stays; a choice for the file's ride names the version of the
// account's ride that the Turfer saw, so that a ride changed meanwhile on
// another device is a conflict and not overwritten.
import { z } from "zod";
import { lineKey } from "../network/lines.ts";
import { pairKey, stopPair } from "../network/segments.ts";
import { stopKey } from "../network/stops.ts";
import { BaseVersion, Uuid, nameWithoutControls, withoutControls } from "../schemas/common.ts";
import type { ErrorCode } from "../schemas/errors.ts";
import type { LineColorWrite } from "../schemas/line-color.ts";
import type { LineWrite } from "../schemas/line.ts";
import { type Ride, type RideWrite, firstRideDay, sameRide } from "../schemas/ride.ts";
import type { RouteWrite } from "../schemas/route.ts";
import type { SegmentWrite } from "../schemas/segment.ts";
import type { StopWrite } from "../schemas/stop.ts";
import { type AccountRows, live, rideOrder } from "./export.ts";
import type { ExportFile } from "./format.ts";

// The rules of the server that an import follows: today in Brussels, and the
// settings in the database with the same names.
export interface ImportRules {
  today: string;
  rides_per_day: number;
  own_lines: number;
  own_stops: number;
  own_routes: number;
  own_segments: number;
  stops_per_route: number;
}

// The Turfer keeps the file's ride instead of this ride of the account, on
// the version of it that the preview showed.
export const ImportChoice = z.object({ ride_id: Uuid, version: BaseVersion.min(1) });
export type ImportChoice = z.infer<typeof ImportChoice>;

// A ride of the account and a ride of the file that leave at one time on one
// day, and differ. And what the file's ride would lose if it took the
// account's ride's place: a route that cannot come along (unclear, or
// without the ride's stops), and a product the account does not have. And
// the rows of the account it would take (account): its line, its stops and
// its route, each where it lands on a row the account has, null where it
// comes new from the file. Such a row, as the account has it now, is what
// the ride gets, not the row as an older file names it. The screen then
// shows the file's ride as the import would write it.
export const ImportConflict = z.object({
  ride_id: Uuid,
  version: z.int(),
  file_ride_id: Uuid,
  without_route: z.boolean(),
  without_product: z.boolean(),
  account: z.object({ line_id: Uuid.nullable(), from_stop_id: Uuid.nullable(), to_stop_id: Uuid.nullable(), route_id: Uuid.nullable() }),
});
export type ImportConflict = z.infer<typeof ImportConflict>;

const count = z.int().min(0);
const NetworkCounts = z.object({ added: count, present: count, unclear: count });

export const ImportCounts = z.object({
  lines: NetworkCounts,
  stops: NetworkCounts,
  line_colors: z.object({ added: count, present: count }),
  routes: NetworkCounts,
  segments: NetworkCounts,
  rides: z.object({
    added: count,
    present: count,
    // Of the rides at a departure the account has: the file's ride kept, or
    // the account's ride kept.
    replaced: count,
    kept: count,
    // Left out by a rule of the server.
    before_first_day: count,
    in_future: count,
    day_full: count,
    // On a line or stop whose name fits more than one row.
    unclear: count,
  }),
  // Rides that come in without their route: it is unclear, or it lacks one
  // of the ride's stops. And without their product: the wallet is not read
  // until step 5.9, and a product only stays when the account has it.
  rides_without_route: count,
  rides_without_product: count,
  wallet_not_read: count,
});
export type ImportCounts = z.infer<typeof ImportCounts>;

// What a client sends to POST /v1/import/preview: the file as it was read,
// and the rides of the account the Turfer chose to replace with the file's
// ride at their departure.
export const ImportPreviewRequest = z.object({
  file: z.unknown(),
  // More than a preview could list: a ride of the account at each departure
  // of a few years.
  keep_file: z.array(ImportChoice).max(10_000),
});
export type ImportPreviewRequest = z.infer<typeof ImportPreviewRequest>;

// And to POST /v1/import: the same, with the cursor of the account that the
// preview looked at (base_cursor). An import on a cursor is refused once the
// account changed since, so what it writes is what the preview showed: the
// plan is made anew for the import, and a route that lost a stop in between
// would otherwise bring a ride in without the route it was shown with. An
// import that replaces a ride always names it; one that only adds may leave
// it out, and then runs on what the account has now.
export const ImportRequest = ImportPreviewRequest.extend({ base_cursor: BaseVersion.optional() }).refine(
  (request) => request.keep_file.length === 0 || request.base_cursor !== undefined,
  { path: ["base_cursor"] },
);
export type ImportRequest = z.infer<typeof ImportRequest>;

// What both answer: what the import does or did, and each ride at a
// departure the account has.
export const ImportResult = z.object({ counts: ImportCounts, conflicts: z.array(ImportConflict) });
export type ImportResult = z.infer<typeof ImportResult>;

// The preview also names the cursor of the account it looked at, the number
// of /v1/changes: the import that follows it sends it back as base_cursor.
export const ImportPreview = ImportResult.extend({ cursor: z.int().min(0) });
export type ImportPreview = z.infer<typeof ImportPreview>;

export interface ImportPlan {
  lines: { id: string; write: LineWrite }[];
  stops: { id: string; write: StopWrite }[];
  line_colors: { line_id: string; write: LineColorWrite }[];
  routes: { id: string; write: RouteWrite }[];
  segments: { stop_a_id: string; stop_b_id: string; write: SegmentWrite }[];
  rides: { id: string; write: RideWrite }[];
  counts: ImportCounts;
  conflicts: ImportConflict[];
}

export type ImportRefusal = Extract<
  ErrorCode,
  "version_conflict" | "line_limit_reached" | "stop_limit_reached" | "route_limit_reached" | "segment_limit_reached" | "route_too_long"
>;

export type ImportPlanning = { ok: true; plan: ImportPlan } | { ok: false; code: ImportRefusal };

// The text of a file as the import writes it: without control characters and
// marks that turn text, which the API refuses in a write since the review of
// phase 3. A file of an older Turfer may hold them and stays readable; what
// comes in holds them no more. In the name of a stop or a municipality each
// run of them becomes a space (nameWithoutControls), so that the stop keeps
// its key and lands where it did before; elsewhere they go. A note or a
// number of a vehicle with nothing left is empty. A number of a line with
// nothing left has nothing to be known by: such a file is damaged (null).
// The wallet is not read until step 5.9.
export function importedText(file: ExportFile): ExportFile | null {
  const optional = (text: string | null) => (text === null ? null : withoutControls(text) || null);
  const lines = file.lines.map((line) => ({ ...line, public_number: withoutControls(line.public_number).trim() }));
  if (lines.some((line) => line.public_number === "")) return null;
  return {
    ...file,
    lines,
    // A name holds a letter or a digit (the format asks it), so it keeps one.
    stops: file.stops.map((stop) => ({
      ...stop,
      name: nameWithoutControls(stop.name),
      municipality: stop.municipality === null ? null : nameWithoutControls(stop.municipality) || null,
    })),
    rides: file.rides.map((ride) => ({ ...ride, vehicle_number: optional(ride.vehicle_number), note: optional(ride.note) })),
  };
}

// The note a ride of the file leaves where it comes in. A file made where
// the key could not open a ride's note (note_unreadable) says nothing of it,
// also when a hand-edited file puts a note next to that flag: the account's
// note stays, and a new ride comes in without one. The plan compares and
// writes with it, and the screen shows the file's ride with it. A note the
// account cannot open either is null here, and writeRide on the server keeps
// a sealed note when a write has none.
export const noteAfterImport = (fileRide: Pick<Ride, "note" | "note_unreadable">, accountRide?: Pick<Ride, "note">): string | null =>
  fileRide.note_unreadable ? (accountRide?.note ?? null) : fileRide.note;

// Where a row of the file lands: on a row the account has, on a new row, or
// nowhere, because its name fits more than one row.
type Landing = { kind: "present"; id: string } | { kind: "added"; id: string } | { kind: "unclear" };

function groupBy<R>(rows: readonly R[], key: (row: R) => string): Map<string, R[]> {
  const groups = new Map<string, R[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

// Finds each row of the file in the account: by its id, else by its key. A
// key that fits one row of each side is that row; none in the account is a
// new row; anything else is unclear. A row of the account that a row of the
// file found by its id is no longer free for another. With oneOfAKind, as
// for stops, whose names the server keeps apart (stop_name_taken), two rows
// of the file with one key that the account has neither of are unclear too:
// made both, the second would be refused and the whole import with it.
// Lines may share a number, so they come in both.
function land<F extends { id: string }, A extends { id: string }>(
  fileRows: readonly F[],
  accountRows: readonly A[],
  fileKey: (row: F) => string | null,
  accountKey: (row: A) => string,
  newId: () => string,
  oneOfAKind = false,
): Map<string, Landing> {
  const landings = new Map<string, Landing>();
  const byId = new Set(accountRows.map((row) => row.id));
  for (const row of fileRows) if (byId.has(row.id)) landings.set(row.id, { kind: "present", id: row.id });
  const unmatched = fileRows.filter((row) => !landings.has(row.id));
  const accountByKey = groupBy(accountRows, accountKey);
  const fileByKey = groupBy(unmatched, (row) => fileKey(row) ?? "");
  for (const row of unmatched) {
    const key = fileKey(row);
    if (key === null) {
      landings.set(row.id, { kind: "unclear" });
      continue;
    }
    const candidates = accountByKey.get(key) ?? [];
    const one = candidates.length === 1 && fileByKey.get(key)!.length === 1 && !landings.has(candidates[0]!.id) ? candidates[0]! : null;
    if (candidates.length === 0) {
      const twins = oneOfAKind && fileByKey.get(key)!.length > 1;
      landings.set(row.id, twins ? { kind: "unclear" } : { kind: "added", id: newId() });
    } else landings.set(row.id, one ? { kind: "present", id: one.id } : { kind: "unclear" });
  }
  return landings;
}

const tally = (landings: Map<string, Landing>) => {
  const all = [...landings.values()];
  return {
    added: all.filter((landing) => landing.kind === "added").length,
    present: all.filter((landing) => landing.kind === "present").length,
    unclear: all.filter((landing) => landing.kind === "unclear").length,
  };
};

// The rows of the account as the plan compares them: their text cleaned the
// way importedText cleans the file. A row kept before the API refused these
// characters may hold them; compared raw, "3\u0085" and the file's "3" were
// two lines, and the same ride with such a note two rides (review of #77).
// Only the comparing sees it so: what the plan writes comes from the file.
function compared(account: AccountRows): AccountRows {
  const optional = (text: string | null) => (text === null ? null : withoutControls(text) || null);
  return {
    ...account,
    lines: account.lines.map((line) => ({ ...line, public_number: withoutControls(line.public_number).trim() })),
    stops: account.stops.map((stop) => ({
      ...stop,
      name: nameWithoutControls(stop.name),
      municipality: stop.municipality === null ? null : nameWithoutControls(stop.municipality) || null,
    })),
    rides: account.rides.map((ride) => ({ ...ride, note: optional(ride.note), vehicle_number: optional(ride.vehicle_number) })),
  };
}

export function planImport({
  file,
  account: kept,
  rules,
  keepFile,
  newId,
}: {
  file: ExportFile;
  account: AccountRows;
  rules: ImportRules;
  keepFile: readonly ImportChoice[];
  newId: () => string;
}): ImportPlanning {
  const account = compared(kept);
  const lineMark = (line: { public_number: string; mode: string }) => `${lineKey(line.public_number)}\n${line.mode}`;
  const lines = land(file.lines, live(account.lines), lineMark, lineMark, newId);
  const stops = land(file.stops, live(account.stops), stopKey, stopKey, newId, true);
  const at = (landings: Map<string, Landing>, id: string) => landings.get(id)!;
  // The id a row of the file lands on, or null while it is unclear.
  const idOf = (landing: Landing) => (landing.kind === "unclear" ? null : landing.id);

  // Routes: the line and the stops they land on, in order. A route with a new
  // line or stop is new.
  const accountRoutes = live(account.routes);
  const routeStops = new Map(accountRoutes.map((route) => [route.id, route.stop_ids]));
  const routeLines = new Map(accountRoutes.map((route) => [route.id, route.line_id]));
  const landedRoute = (route: ExportFile["routes"][number]) => {
    const lineId = idOf(at(lines, route.line_id));
    const stopIds = route.stop_ids.map((stop) => idOf(at(stops, stop)));
    return lineId === null || stopIds.includes(null) ? null : { lineId, stopIds: stopIds as string[] };
  };
  const routeMark = (lineId: string, stopIds: readonly string[]) => [lineId, ...stopIds].join(" ");
  // What each route is, its line and its stops, also a wiped one: a ride
  // compares its route by what it is, not by its id. Two routes of one line
  // along the same stops are the same route to a ride.
  const routeMarks = new Map(account.routes.map((route) => [route.id, routeMark(route.line_id, route.stop_ids)]));
  // The routes the account wiped. A ride keeps a wiped route, and the export
  // leaves it out of the ride (keptIf in export.ts).
  const wipedRoutes = new Set(account.routes.filter((route) => route.deleted).map((route) => route.id));
  const routes = land(
    file.routes,
    accountRoutes,
    (route) => {
      const landed = landedRoute(route);
      return landed && routeMark(landed.lineId, landed.stopIds);
    },
    (route) => routeMark(route.line_id, route.stop_ids),
    newId,
  );
  const routeWrites: ImportPlan["routes"] = [];
  for (const route of file.routes) {
    const landing = at(routes, route.id);
    if (landing.kind !== "added") continue;
    const { lineId, stopIds } = landedRoute(route)!;
    if (stopIds.length > rules.stops_per_route) return { ok: false, code: "route_too_long" };
    routeWrites.push({ id: landing.id, write: { line_id: lineId, stop_ids: stopIds, base_version: 0 } });
    routeStops.set(landing.id, stopIds);
    routeLines.set(landing.id, lineId);
    routeMarks.set(landing.id, routeMark(lineId, stopIds));
  }

  // Lines and stops in the order of the file; a new one is written new.
  const lineWrites: ImportPlan["lines"] = file.lines.flatMap((line) => {
    const landing = at(lines, line.id);
    return landing.kind === "added" ? [{ id: landing.id, write: { public_number: line.public_number, mode: line.mode, base_version: 0 } }] : [];
  });
  const stopWrites: ImportPlan["stops"] = file.stops.flatMap((stop) => {
    const landing = at(stops, stop.id);
    return landing.kind === "added" ? [{ id: landing.id, write: { name: stop.name, municipality: stop.municipality, base_version: 0 } }] : [];
  });

  // A colour: the account's own stays; one that was wiped comes back on its
  // version. One row per line, also after a wipe.
  const colourRows = new Map(account.line_colors.map((row) => [row.line_id, row]));
  const colourWrites: ImportPlan["line_colors"] = [];
  let coloursPresent = 0;
  for (const line of file.lines) {
    const lineId = idOf(at(lines, line.id));
    if (line.color === null || lineId === null) continue;
    const row = colourRows.get(lineId);
    if (row && !row.deleted) coloursPresent++;
    else colourWrites.push({ line_id: lineId, write: { color: line.color, base_version: row?.version ?? 0 } });
  }

  // A segment: the account's own stays; one that was wiped comes back on the
  // version of its tombstone, as the API wants.
  const segmentRows = new Map(account.segments.map((row) => [pairKey(row.stop_a_id, row.stop_b_id), row]));
  const segmentWrites: ImportPlan["segments"] = [];
  const segmentCounts = { added: 0, present: 0, unclear: 0 };
  for (const segment of file.segments) {
    const [a, b] = [idOf(at(stops, segment.stop_a_id)), idOf(at(stops, segment.stop_b_id))];
    if (a === null || b === null) {
      segmentCounts.unclear++;
      continue;
    }
    const row = segmentRows.get(pairKey(a, b));
    if (row && !row.deleted) {
      segmentCounts.present++;
      continue;
    }
    const [stop_a_id, stop_b_id] = stopPair(a, b);
    segmentWrites.push({ stop_a_id, stop_b_id, write: { distance_m: segment.distance_m, duration_s: segment.duration_s, base_version: row?.version ?? 0 } });
    segmentCounts.added++;
  }

  // The rides, by day and departure: on a full day the earliest come in.
  const accountRides = live(account.rides);
  const ridesById = new Set(accountRides.map((ride) => ride.id));
  const departures = new Map(accountRides.filter((ride) => ride.planned_departure !== null).map((ride) => [`${ride.service_date} ${ride.planned_departure!}`, ride]));
  // Rides without a departure, by day, but those that a ride of the file
  // finds by its id: each is present once.
  const foundById = new Set(file.rides.map((ride) => ride.id).filter((id) => ridesById.has(id)));
  const withoutDeparture = groupBy(
    accountRides.filter((ride) => ride.planned_departure === null && !foundById.has(ride.id)),
    (ride) => ride.service_date,
  );
  const perDay = new Map<string, number>();
  for (const ride of accountRides) perDay.set(ride.service_date, (perDay.get(ride.service_date) ?? 0) + 1);
  const wallet = new Set(live(account.wallet).map((item) => item.id));
  // So with a pass the account wiped: the ride keeps it, the export does not.
  const wipedPasses = new Set(account.wallet.filter((item) => item.deleted).map((item) => item.id));
  const choices = new Map(keepFile.map((choice) => [choice.ride_id, choice.version]));
  const chosen = new Set<string>();

  const rideCounts = { added: 0, present: 0, replaced: 0, kept: 0, before_first_day: 0, in_future: 0, day_full: 0, unclear: 0 };
  let withoutRoute = 0;
  let withoutProduct = 0;
  const rideWrites: ImportPlan["rides"] = [];
  const conflicts: ImportConflict[] = [];

  // What a ride of the file becomes in the account: the write, and how to
  // tell whether a ride of the account is the same ride. Null when its line
  // or a stop is unclear.
  type FileRide = ExportFile["rides"][number];
  const prepared = new Map<string, ReturnType<typeof prepare>>();
  function prepare(ride: FileRide) {
    const [lineId, fromId, toId] = [idOf(at(lines, ride.line_id)), idOf(at(stops, ride.from_stop_id)), idOf(at(stops, ride.to_stop_id))];
    if (lineId === null || fromId === null || toId === null) return null;
    // A route that is new to a ride must be of the ride's line and have both
    // its stops (requireOnRoute on the server): a ride rode between two stops
    // of its route. The account may have moved a route to another line.
    const routeId = ride.route_id === null ? null : idOf(at(routes, ride.route_id));
    const onRoute =
      routeId !== null && routeLines.get(routeId) === lineId && [fromId, toId].every((stop) => routeStops.get(routeId)?.includes(stop));
    const productId = ride.wallet_item_id !== null && wallet.has(ride.wallet_item_id) ? ride.wallet_item_id : null;
    const write: RideWrite = {
      service_date: ride.service_date,
      line_id: lineId,
      route_id: onRoute ? routeId : null,
      from_stop_id: fromId,
      to_stop_id: toId,
      planned_departure: ride.planned_departure,
      planned_arrival: ride.planned_arrival,
      departure_delay_min: ride.departure_delay_min,
      arrival_delay_min: ride.arrival_delay_min,
      distance_m: ride.distance_m,
      detour: ride.detour,
      vehicle_number: ride.vehicle_number,
      wallet_item_id: productId,
      note: noteAfterImport(ride),
      base_version: 0,
    };
    // The same ride: every value the same, and the same route by what it is.
    // A route that did not land, unclear or without the ride's stops, says
    // nothing either way, and neither does a note the file could not open
    // (noteAfterImport): a note alone makes no other ride. A route or a pass
    // that the account wiped is one the export leaves out of the ride: the
    // account's ride that still carries it is the same ride as the file's
    // ride without it, and for a route also as the file's ride on a route of
    // that line and those stops, from an export of before the wipe. Compared
    // with the wiped row itself, a file that came back by way of another
    // account brought the ride in twice, or asked which ride to keep.
    const fileRoute = ride.route_id === null ? "" : onRoute ? routeMarks.get(routeId)! : null;
    const routesOf = (mine: Ride) => {
      if (mine.route_id === null) return [""];
      const mark = routeMarks.get(mine.route_id) ?? mine.route_id;
      return wipedRoutes.has(mine.route_id) ? ["", mark] : [mark];
    };
    const passOf = (mine: Ride) => (mine.wallet_item_id !== null && wipedPasses.has(mine.wallet_item_id) ? null : mine.wallet_item_id);
    const same = (mine: Ride) =>
      sameRide(mine, { ...write, route_id: mine.route_id, wallet_item_id: mine.wallet_item_id, note: noteAfterImport(ride, mine) }) &&
      productId === passOf(mine) &&
      (fileRoute === null || routesOf(mine).includes(fileRoute));
    const present = (landing: Landing, id: string | null) => (landing.kind === "present" ? id : null);
    const account = {
      line_id: present(at(lines, ride.line_id), lineId),
      from_stop_id: present(at(stops, ride.from_stop_id), fromId),
      to_stop_id: present(at(stops, ride.to_stop_id), toId),
      route_id: onRoute && ride.route_id !== null ? present(at(routes, ride.route_id), routeId) : null,
    };
    // How much the ride says nothing of: its route, its note.
    const vagueness = (fileRoute === null ? 1 : 0) + (ride.note_unreadable ? 1 : 0);
    return { write, onRoute, productId, same, vagueness, account };
  }
  const preparedOf = (ride: FileRide): ReturnType<typeof prepare> => {
    let ready = prepared.get(ride.id);
    if (ready === undefined) {
      ready = prepare(ride);
      prepared.set(ride.id, ready);
    }
    return ready;
  };
  // Of a ride whose line and stops are clear: the loose rides below.
  const readyOf = (ride: FileRide) => preparedOf(ride)!;
  // A ride of the file that takes the place of the account's ride keeps the
  // account's note when the file says nothing of it (noteAfterImport).
  const written = (ride: FileRide, ready: NonNullable<ReturnType<typeof prepare>>, id: string, baseVersion: number, mine?: Ride) => {
    rideWrites.push({ id, write: { ...ready.write, note: noteAfterImport(ride, mine), base_version: baseVersion } });
    if (ride.route_id !== null && !ready.onRoute) withoutRoute++;
    if (ride.wallet_item_id !== null && ready.productId === null) withoutProduct++;
  };
  const counted = (ride: FileRide) => ride.service_date >= firstRideDay && ride.service_date <= rules.today && !ridesById.has(ride.id);

  // Rides without a departure are found as the very same ride, once for each
  // ride of the account. A ride that says nothing of its route or its note
  // can be the same as more than one, so taking the first that fits could
  // take the account's ride that another ride of the file needs, and that
  // ride would come in twice; two rides can be as vague in different ways,
  // so no order of turns avoids it. Which ride of the file is which ride of
  // the account is therefore a matching on each day: a ride that finds none
  // free may move an earlier one to another ride it fits (an augmenting
  // path), so every ride that can be found is found. Rides that say
  // everything take their turn first, then the vaguer ones: a ride once found
  // stays found, so a vaguer ride never leaves one that says everything out.
  const sorted = [...file.rides].sort(rideOrder);
  const foundAsSame = new Set<string>();
  const loose = groupBy(
    sorted.filter((ride) => ride.planned_departure === null && counted(ride) && preparedOf(ride) !== null),
    (ride) => ride.service_date,
  );
  for (const [day, rides] of loose) {
    const mine = withoutDeparture.get(day) ?? [];
    if (mine.length === 0) continue;
    // A stable sort: within each vagueness, the order of the file.
    const turns = [...rides].sort((a, b) => readyOf(a).vagueness - readyOf(b).vagueness);
    const fits = new Map<number, number[]>();
    const fitsOf = (turn: number) => {
      if (!fits.has(turn)) fits.set(turn, mine.flatMap((ride, at) => (readyOf(turns[turn]!).same(ride) ? [at] : [])));
      return fits.get(turn)!;
    };
    // The turn that holds each ride of the account, or -1.
    const holder = mine.map(() => -1);
    const take = (turn: number, tried: Set<number>): boolean => {
      for (const at of fitsOf(turn)) {
        if (tried.has(at)) continue;
        tried.add(at);
        if (holder[at] === -1 || take(holder[at]!, tried)) {
          holder[at] = turn;
          return true;
        }
      }
      return false;
    };
    // Once every ride of the account is taken, no later turn finds one.
    let taken = 0;
    for (let turn = 0; turn < turns.length && taken < mine.length; turn++) if (take(turn, new Set())) taken++;
    for (const turn of holder) if (turn !== -1) foundAsSame.add(turns[turn]!.id);
  }

  for (const ride of sorted) {
    if (ride.service_date < firstRideDay) {
      rideCounts.before_first_day++;
      continue;
    }
    if (ride.service_date > rules.today) {
      rideCounts.in_future++;
      continue;
    }
    if (ridesById.has(ride.id) || foundAsSame.has(ride.id)) {
      rideCounts.present++;
      continue;
    }
    const ready = preparedOf(ride);
    if (!ready) {
      rideCounts.unclear++;
      continue;
    }

    if (ride.planned_departure !== null) {
      const mine = departures.get(`${ride.service_date} ${ride.planned_departure}`);
      if (mine && ready.same(mine)) {
        rideCounts.present++;
        continue;
      }
      if (mine) {
        conflicts.push({
          ride_id: mine.id,
          version: mine.version,
          file_ride_id: ride.id,
          without_route: ride.route_id !== null && !ready.onRoute,
          without_product: ride.wallet_item_id !== null && ready.productId === null,
          account: ready.account,
        });
        const version = choices.get(mine.id);
        if (version === undefined) {
          rideCounts.kept++;
        } else if (version !== mine.version) {
          return { ok: false, code: "version_conflict" };
        } else {
          chosen.add(mine.id);
          rideCounts.replaced++;
          written(ride, ready, mine.id, mine.version, mine);
        }
        continue;
      }
    }

    const onDay = perDay.get(ride.service_date) ?? 0;
    if (onDay >= rules.rides_per_day) {
      rideCounts.day_full++;
      continue;
    }
    perDay.set(ride.service_date, onDay + 1);
    rideCounts.added++;
    written(ride, ready, newId(), 0);
  }
  // A choice for a ride that is no longer at such a departure, or no longer
  // there at all: the account changed since the preview.
  if (keepFile.some((choice) => !chosen.has(choice.ride_id))) return { ok: false, code: "version_conflict" };

  // What the account may have of its own, with what the import adds or brings
  // back: the whole import, or nothing.
  const limits: [number, number, ImportRefusal][] = [
    [live(account.lines).length + lineWrites.length, rules.own_lines, "line_limit_reached"],
    [live(account.stops).length + stopWrites.length, rules.own_stops, "stop_limit_reached"],
    [accountRoutes.length + routeWrites.length, rules.own_routes, "route_limit_reached"],
    [live(account.segments).length + segmentWrites.length, rules.own_segments, "segment_limit_reached"],
  ];
  // Only a kind the import adds to, as enterOwn on the server: an account
  // over a limit that the admin lowered still takes rides on what it has.
  const broken = limits.find(([after, limit], at) => after > limit && [lineWrites, stopWrites, routeWrites, segmentWrites][at]!.length > 0);
  if (broken) return { ok: false, code: broken[2] };

  return {
    ok: true,
    plan: {
      lines: lineWrites,
      stops: stopWrites,
      line_colors: colourWrites,
      routes: routeWrites,
      segments: segmentWrites,
      rides: rideWrites,
      counts: {
        lines: tally(lines),
        stops: tally(stops),
        line_colors: { added: colourWrites.length, present: coloursPresent },
        routes: tally(routes),
        segments: segmentCounts,
        rides: rideCounts,
        rides_without_route: withoutRoute,
        rides_without_product: withoutProduct,
        wallet_not_read: file.wallet.length,
      },
      conflicts,
    },
  };
}

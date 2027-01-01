// The API of Turfer, played for the tests of the web app: the answers of /v1
// for one invented Turfer, kept in memory. It finds the route in the same
// list as the server (openapi.ts) and checks the input with the same function
// (checkedInput), in the same order: the address, then the session, then
// the input. Each route it plays follows the server's rules in the server's
// order: a version per row, tombstones, the rules for rides, the limits from
// the settings, and the notes the server cannot open. A route of the server
// that it does not play is refused loudly, never answered with a guess.
// tests/database/played-api-parity.test.ts sends the same requests to both
// and compares every answer; a rule that changes on one side fails there.
import {
  type AccountRows,
  type ErrorCode,
  ExportImpossible,
  type ImportPlan,
  type ImportPreviewRequest,
  type ImportRequest,
  type ImportRules,
  type Line,
  type LineColor,
  LineColorWrite,
  type LineWrite,
  type Me,
  MeWrite,
  type ProfileAgeGroup,
  Reward,
  type Ride,
  type RideWrite,
  type Route,
  type RouteWrite,
  type Segment,
  type SegmentWrite,
  SignUpAnswer,
  SignUpRequest,
  type Stop,
  type StopWrite,
  type Tariffs,
  type WalletItem,
  exportOf,
  importedText,
  planImport,
  readExport,
  returnAddress,
  sameStop,
  stopPair,
} from "@turfer/core";
import type { z } from "zod";
import { routes as serverRoutes } from "../../apps/server/src/api/openapi.ts";
import { ApiError } from "../../apps/server/src/http/errors.ts";
import { type RouteSpec, checkedBody, checkedInput } from "../../apps/server/src/http/routes.ts";
import { type SettingKey, type SettingValue, settingDefinitions } from "../../apps/server/src/settings.ts";

export interface PlayedRequest {
  method: string;
  // The path with its query: /v1/rides/…?base_version=3.
  url: string;
  body?: unknown;
}

export interface PlayedAnswer {
  status: number;
  body: unknown;
  // A page that is no answer of the API, such as the error page of a proxy:
  // the body is its HTML.
  html?: true;
}

export interface PlayedState {
  signedIn: boolean;
  // Where the browser comes back after the sign-in it started, if it did.
  returnTo: string | null;
  // Which note keys the server has now: a note sealed with another key is
  // one it cannot open, as after a key was rotated away.
  noteKey: string;
  me: Me;
  rides: Ride[];
  lines: Line[];
  stops: Stop[];
  routes: Route[];
  segments: Segment[];
  lineColors: LineColor[];
  wallet: WalletItem[];
  ageGroups: ProfileAgeGroup[];
  // Shared data, the same for every Turfer, as the admin wrote it.
  rewards: Reward[];
  tariffs: Tariffs;
  // The passwords that the service for breaches knows, as a test names
  // them: the server asks it only when registration is open or on
  // invitation.
  breached: string[];
}

export type PlayedSettings = Partial<{ [K in SettingKey]: SettingValue<K> }>;

export interface PlayedOptions extends Partial<PlayedState> {
  // Today in Brussels, as the server's clock has it.
  today: string;
  // Settings in the database, as the admin set them; the server's default
  // for every other one, and for one that breaks its rules.
  settings?: PlayedSettings;
}

const refuse = (status: number, code: ErrorCode): PlayedAnswer => ({ status, body: { code } });

class Refusal extends Error {
  readonly answer: PlayedAnswer;

  constructor(answer: PlayedAnswer) {
    super("refused");
    this.answer = answer;
  }
}

const refusal = (status: number, code: ErrorCode) => new Refusal(refuse(status, code));

interface Versioned {
  version: number;
  deleted: boolean;
}

export const playedId = (n: number) => `0190c8a0-0000-7000-8000-${String(n).padStart(12, "0")}`;

// The routes of the server that the played API plays, by their operationId:
// what the web app reads and writes. Another route of the server is refused
// loudly; add it here, with its rules, once a screen needs it.
export const playedOperations: ReadonlySet<string> = new Set([
  "getSignedIn",
  "getMe",
  "putMe",
  "listChanges",
  "putRide",
  "deleteRide",
  "putLine",
  "deleteLine",
  "putStop",
  "deleteStop",
  "putRoute",
  "deleteRoute",
  "putSegment",
  "deleteSegment",
  "putLineColor",
  "listRewards",
  "getTariffs",
  "getExport",
  "previewImport",
  "postImport",
]);

// The route of an address, as Fastify finds it: the whole path, each part of
// the address one part of the path, the parts in the path decoded. A part
// may be empty, as in /v1/rides/: the schema of the route refuses it.
function routeOf(method: string, pathname: string): { spec: RouteSpec; params: Record<string, string> } | undefined {
  for (const spec of serverRoutes) {
    if (spec.method.toUpperCase() !== method) continue;
    const names: string[] = [];
    const pattern = spec.path.replace(/\{(\w+)\}/g, (_, name: string) => {
      names.push(name);
      return "([^/]*)";
    });
    const match = new RegExp(`^${pattern}$`).exec(pathname);
    if (!match) continue;
    try {
      return { spec, params: Object.fromEntries(names.map((name, i) => [name, decodeURIComponent(match[i + 1] ?? "")])) };
    } catch {
      return undefined;
    }
  }
  return undefined;
}

// The query as Fastify gives it: one value per key, and a list for a key
// that comes more than once.
function queryOf(search: URLSearchParams): Record<string, string | string[]> {
  const query: Record<string, string | string[]> = {};
  for (const key of new Set(search.keys())) {
    const values = search.getAll(key);
    query[key] = values.length === 1 ? (values[0] ?? "") : values;
  }
  return query;
}

export function playedApi({ today, settings = {}, ...seed }: PlayedOptions) {
  const state: PlayedState = {
    signedIn: true,
    returnTo: null,
    noteKey: "own",
    me: { locale: "nl", theme: "system", share_dashboard: false, version: 1 },
    rides: [],
    lines: [],
    stops: [],
    routes: [],
    segments: [],
    lineColors: [],
    wallet: [],
    ageGroups: [],
    rewards: [],
    tariffs: { age_groups: [], products: [], tariffs: [] },
    breached: [],
    // A copy: what one test writes must not be there for the next.
    ...structuredClone(seed),
  };
  // One clock for every write of the account, above every version handed in.
  const versions = [state.rides, state.lines, state.stops, state.routes, state.segments, state.lineColors, state.wallet, state.ageGroups].flatMap((rows) =>
    rows.map((row) => row.version),
  );
  let clock = Math.max(state.me.version, ...versions);
  const calls: PlayedRequest[] = [];
  // What a test lets the server do instead: an answer of its own, or
  // "offline" for a request that never arrives.
  // After: the server did the work, and the test decides what comes back,
  // such as nothing at all for an answer that got lost on the way.
  // Wait: the request arrives only once the promise is kept, for an answer
  // that comes after the visitor went on.
  // Answered: the server did the work, and its answer arrives only once the
  // promise is kept, for another answer that overtakes it.
  const hooks: {
    before?: (request: PlayedRequest) => PlayedAnswer | "offline" | undefined;
    after?: (request: PlayedRequest, answer: PlayedAnswer) => PlayedAnswer | "offline" | undefined;
    wait?: (request: PlayedRequest) => Promise<void> | undefined;
    answered?: (request: PlayedRequest) => Promise<void> | undefined;
  } = {};

  // As createSettings on the server: a setting that breaks its rules gives
  // the default.
  const setting = <K extends SettingKey>(key: K): SettingValue<K> => {
    const definition = settingDefinitions[key];
    const parsed = definition.schema.safeParse(settings[key]);
    return settings[key] !== undefined && parsed.success ? parsed.data : definition.default;
  };

  // The key that sealed each note, by the id of its ride: the key the server
  // had when the note was written. A ride handed in with a note the server
  // cannot open has lost its key for good.
  const seals = new Map<string, string>();
  for (const ride of state.rides) if (ride.note_unreadable) seals.set(ride.id, "lost");

  // A ride as the server answers it: without a note it cannot open.
  const shown = (ride: Ride): Ride => {
    if (ride.note_unreadable || ride.note === null) return ride;
    return (seals.get(ride.id) ?? "own") === state.noteKey ? ride : { ...ride, note: null, note_unreadable: true };
  };

  // As putVersioned on the server.
  function put<R extends Versioned>(current: R | undefined, baseVersion: number, same: (row: R) => boolean, create: () => R, change: (row: R) => R): R {
    if (!current) {
      if (baseVersion !== 0) throw refusal(404, "not_found");
      return create();
    }
    if (current.version !== baseVersion) {
      if (!current.deleted && same(current)) return current;
      throw refusal(409, "version_conflict");
    }
    return change(current);
  }

  // As wipeVersioned on the server.
  function wipe<R extends Versioned>(current: R | undefined, baseVersion: number, wiped: (row: R) => R): R {
    if (!current) throw refusal(404, "not_found");
    if (current.deleted) return current;
    if (current.version !== baseVersion) throw refusal(409, "version_conflict");
    return wiped(current);
  }

  const live = <R extends { id: string; deleted: boolean }>(rows: R[], id: string) => rows.some((row) => row.id === id && !row.deleted);
  const replace = <R>(rows: R[], is: (row: R) => boolean, next: R) => {
    const at = rows.findIndex(is);
    if (at < 0) rows.push(next);
    else rows[at] = next;
    return next;
  };

  // As enterOwn on the server: a row that joins the account's own, new or
  // back from a wipe, must leave room.
  const enterOwn = (rows: Versioned[], key: "own_lines" | "own_stops" | "own_routes" | "own_segments", code: ErrorCode) => {
    if (rows.filter((row) => !row.deleted).length >= setting(key)) throw refusal(409, code);
  };

  // As touchWipedPasses on the server: a write or wipe of a ride that names
  // a wiped pass, before or after, gives that pass the next version, after
  // the ride's own, one pass at a time.
  const touchWipedPasses = (ids: readonly (string | null | undefined)[]) => {
    for (const passId of new Set(ids)) {
      const item = state.wallet.find((each) => each.id === passId && each.deleted);
      if (item) item.version = ++clock;
    }
  };

  function putRide(id: string, body: RideWrite): Ride {
    if (body.service_date > today) throw refusal(400, "ride_in_future");
    const stored = state.rides.find((ride) => ride.id === id);
    const current = stored && shown(stored);
    const { base_version, ...values } = body;
    const fields = Object.keys(values) as (keyof typeof values)[];
    // As checkPlaces: a line and stops that still exist, and a route that
    // still exists and has both stops, unless the ride had it already.
    const checkPlaces = () => {
      const places = live(state.lines, body.line_id) && live(state.stops, body.from_stop_id) && live(state.stops, body.to_stop_id);
      const onRoute = (route: Route) => !route.deleted && route.stop_ids.includes(body.from_stop_id) && route.stop_ids.includes(body.to_stop_id);
      const route = body.route_id === null || body.route_id === current?.route_id || state.routes.some((known) => known.id === body.route_id && onRoute(known));
      if (!places || !route) throw refusal(400, "reference_not_found");
    };
    // As enterDay: a ride that comes onto a day must leave room on it.
    const enterDay = () => {
      const others = state.rides.filter((ride) => ride.id !== id && !ride.deleted && ride.service_date === body.service_date);
      if (others.length >= setting("rides_per_day")) throw refusal(409, "ride_day_full");
    };
    // What the database refuses when the row is written, in its order: the
    // product (a trigger before the row), the departure (a unique index),
    // then the route on the ride's line (a foreign key, after the row).
    const write = (): Ride => {
      const product = body.wallet_item_id === null || state.wallet.some((item) => item.id === body.wallet_item_id);
      if (!product) throw refusal(400, "reference_not_found");
      const taken = state.rides.some(
        (ride) => ride.id !== id && !ride.deleted && ride.service_date === body.service_date && ride.planned_departure !== null && ride.planned_departure === body.planned_departure,
      );
      if (taken) throw refusal(409, "ride_departure_taken");
      if (body.route_id !== null && !state.routes.some((route) => route.id === body.route_id && route.line_id === body.line_id)) {
        throw refusal(400, "reference_not_found");
      }
      // A write without a note keeps a note the server cannot open, so that
      // the right key still finds it; a new note replaces it.
      const kept = body.note === null && current?.note_unreadable === true;
      const note = kept ? stored!.note : values.note;
      if (!kept) seals.set(id, state.noteKey);
      const ride = replace(state.rides, (row) => row.id === id, {
        ...values,
        id,
        note,
        distance_source: body.distance_m === null ? null : ("manual" as const),
        note_unreadable: kept && stored!.note_unreadable,
        version: ++clock,
        deleted: false,
      });
      touchWipedPasses([stored?.wallet_item_id, body.wallet_item_id]);
      return shown(ride);
    };
    return put(
      current,
      base_version,
      (ride) => fields.every((field) => ride[field] === values[field]),
      () => {
        checkPlaces();
        enterDay();
        return write();
      },
      (ride) => {
        checkPlaces();
        if (ride.deleted || ride.service_date !== body.service_date) enterDay();
        return write();
      },
    );
  }

  // As the server: the note and the number of the vehicle go for good. The
  // answer is the tombstone (the response schema keeps only that).
  function wipeRide(id: string, baseVersion: number): Ride {
    const stored = state.rides.find((ride) => ride.id === id);
    return wipe(stored && shown(stored), baseVersion, () => {
      seals.delete(id);
      const wiped = replace(state.rides, (ride) => ride.id === id, { ...stored!, note: null, note_unreadable: false, vehicle_number: null, version: ++clock, deleted: true });
      touchWipedPasses([wiped.wallet_item_id]);
      return wiped;
    });
  }

  function putLine(id: string, { base_version, ...values }: LineWrite): Line {
    const write = (): Line => replace(state.lines, (line) => line.id === id, { ...values, id, version: ++clock, deleted: false });
    return put(
      state.lines.find((line) => line.id === id),
      base_version,
      (line) => line.public_number === values.public_number && line.mode === values.mode,
      () => {
        enterOwn(state.lines, "own_lines", "line_limit_reached");
        return write();
      },
      (line) => {
        if (line.deleted) enterOwn(state.lines, "own_lines", "line_limit_reached");
        return write();
      },
    );
  }

  // As lines.ts: a line that a live route or a live ride uses stays.
  function wipeLine(id: string, baseVersion: number): Line {
    const stored = state.lines.find((line) => line.id === id);
    return wipe(stored, baseVersion, () => {
      const used = state.routes.some((route) => !route.deleted && route.line_id === id) || state.rides.some((ride) => !ride.deleted && ride.line_id === id);
      if (used) throw refusal(409, "in_use");
      return replace(state.lines, (line) => line.id === id, { ...stored!, version: ++clock, deleted: true });
    });
  }

  // As the deleted_at that a stop and the segments its wipe took along share
  // on the server: by the pair of each such segment, and by the stop, the
  // wipe that set it. A segment that is written or wiped since, or a stop
  // that is written, no longer shares it.
  const wipedWith = new Map<string, string>();
  const stopWipes = new Map<string, string>();
  const pairOf = (segment: Pick<Segment, "stop_a_id" | "stop_b_id">) => `${segment.stop_a_id} ${segment.stop_b_id}`;

  function putStop(id: string, { base_version, ...values }: StopWrite): Stop {
    // As requireFreeName: no other stop of the account is the same stop.
    const freeName = () => {
      if (state.stops.some((stop) => stop.id !== id && !stop.deleted && sameStop(stop, values))) throw refusal(409, "stop_name_taken");
    };
    const write = (): Stop => {
      stopWipes.delete(id);
      return replace(state.stops, (stop) => stop.id === id, { ...values, id, version: ++clock, deleted: false });
    };
    return put(
      state.stops.find((stop) => stop.id === id),
      base_version,
      (stop) => stop.name === values.name && stop.municipality === values.municipality,
      () => {
        freeName();
        enterOwn(state.stops, "own_stops", "stop_limit_reached");
        return write();
      },
      (stop) => {
        freeName();
        if (stop.deleted) enterOwn(state.stops, "own_stops", "stop_limit_reached");
        return write();
      },
    );
  }

  // As stops.ts: a stop that a live route or a live ride uses stays. Its
  // live segments go with it, first, as the server wipes them first, and the
  // answer names those (the response schema keeps their tombstones), also
  // when the same wipe is sent again.
  function wipeStop(id: string, baseVersion: number): Stop & { segments: Segment[] } {
    const stored = state.stops.find((stop) => stop.id === id);
    const stop = wipe(stored, baseVersion, () => {
      const used =
        state.routes.some((route) => !route.deleted && route.stop_ids.includes(id)) ||
        state.rides.some((ride) => !ride.deleted && (ride.from_stop_id === id || ride.to_stop_id === id));
      if (used) throw refusal(409, "in_use");
      const token = `${id} ${String(clock + 1)}`;
      stopWipes.set(id, token);
      for (const segment of state.segments.filter((row) => !row.deleted && (row.stop_a_id === id || row.stop_b_id === id))) {
        wipedWith.set(pairOf(segment), token);
        replace(state.segments, (row) => row === segment, { ...segment, version: ++clock, deleted: true });
      }
      return replace(state.stops, (row) => row.id === id, { ...stored!, version: ++clock, deleted: true });
    });
    const token = stopWipes.get(id);
    const segments = state.segments
      .filter((segment) => segment.deleted && token !== undefined && wipedWith.get(pairOf(segment)) === token)
      .sort((a, b) => a.version - b.version);
    return { ...stop, segments };
  }

  // As line-routes.ts: a route no longer than the setting, on a line and
  // stops that still exist, and on its line once a ride took it.
  function putRoute(id: string, { base_version, ...values }: RouteWrite): Route {
    const check = () => {
      if (values.stop_ids.length > setting("stops_per_route")) throw refusal(409, "route_too_long");
      if (!live(state.lines, values.line_id) || !values.stop_ids.every((stop) => live(state.stops, stop))) throw refusal(400, "reference_not_found");
    };
    const write = (): Route => replace(state.routes, (route) => route.id === id, { ...values, id, version: ++clock, deleted: false });
    return put(
      state.routes.find((route) => route.id === id),
      base_version,
      (route) => route.line_id === values.line_id && route.stop_ids.join() === values.stop_ids.join(),
      () => {
        check();
        enterOwn(state.routes, "own_routes", "route_limit_reached");
        return write();
      },
      (route) => {
        check();
        // As requireNoRide: a ride on the route, also a wiped one, keeps it
        // on the line of that ride.
        if (route.line_id !== values.line_id && state.rides.some((ride) => ride.route_id === id)) throw refusal(409, "in_use");
        if (route.deleted) enterOwn(state.routes, "own_routes", "route_limit_reached");
        return write();
      },
    );
  }

  // A ride keeps a route that is wiped: nothing else is asked.
  function wipeRoute(id: string, baseVersion: number): Route {
    const stored = state.routes.find((route) => route.id === id);
    return wipe(stored, baseVersion, () => replace(state.routes, (route) => route.id === id, { ...stored!, version: ++clock, deleted: true }));
  }

  // As segments.ts: one row per pair of stops, whichever way the address
  // names them, also after a wipe.
  const ofPair = ([a, b]: [string, string]) => (segment: Segment) => segment.stop_a_id === a && segment.stop_b_id === b;

  function putSegment(stopId: string, otherStopId: string, { base_version, ...values }: SegmentWrite): Segment {
    const pair = stopPair(stopId, otherStopId);
    // The stops are in the address: one that is gone is not found.
    if (!pair.every((stop) => live(state.stops, stop))) throw refusal(404, "not_found");
    const write = (): Segment => {
      wipedWith.delete(pair.join(" "));
      return replace(state.segments, ofPair(pair), { stop_a_id: pair[0], stop_b_id: pair[1], ...values, version: ++clock, deleted: false });
    };
    return put(
      state.segments.find(ofPair(pair)),
      base_version,
      (segment) => segment.distance_m === values.distance_m && segment.duration_s === values.duration_s,
      () => {
        enterOwn(state.segments, "own_segments", "segment_limit_reached");
        return write();
      },
      (segment) => {
        if (segment.deleted) enterOwn(state.segments, "own_segments", "segment_limit_reached");
        return write();
      },
    );
  }

  function wipeSegment(stopId: string, otherStopId: string, baseVersion: number): Segment {
    const pair = stopPair(stopId, otherStopId);
    const stored = state.segments.find(ofPair(pair));
    return wipe(stored, baseVersion, () => {
      wipedWith.delete(pair.join(" "));
      return replace(state.segments, ofPair(pair), { ...stored!, version: ++clock, deleted: true });
    });
  }

  // A colour is written on the one row of its line, also after a wipe. The
  // database asks only that the line exists, also when it was wiped.
  function putLineColor(lineId: string, { base_version, color }: z.output<typeof LineColorWrite>): LineColor {
    const write = (): LineColor => replace(state.lineColors, (row) => row.line_id === lineId, { line_id: lineId, color, version: ++clock, deleted: false });
    return put(
      state.lineColors.find((row) => row.line_id === lineId),
      base_version,
      (row) => row.color === color,
      () => {
        if (!state.lines.some((line) => line.id === lineId)) throw refusal(404, "not_found");
        return write();
      },
      write,
    );
  }

  // As putVersioned on the profile, which always exists: the same theme on
  // an old version is the same answer, and a write on the version it saw
  // takes a new one, also with the theme it had.
  function putMe({ theme, base_version }: z.output<typeof MeWrite>): Me {
    if (base_version !== state.me.version) {
      if (state.me.theme === theme) return state.me;
      throw refusal(409, "version_conflict");
    }
    state.me = { ...state.me, theme, version: ++clock };
    return state.me;
  }

  // The account's own rows, wiped ones too, as the export and the import read
  // them on the server (changesOf from 0).
  const accountRows = (): AccountRows => ({
    lines: state.lines,
    stops: state.stops,
    routes: state.routes,
    segments: state.segments,
    line_colors: state.lineColors,
    wallet: state.wallet,
    rides: state.rides.map(shown),
  });

  function exported() {
    try {
      return exportOf(accountRows());
    } catch (error) {
      // As the server: a 500, with the reason in its log only.
      if (error instanceof ExportImpossible) throw refusal(500, "internal_error");
      throw error;
    }
  }

  // As planned() in apps/server/src/api/import-export.ts: the file first,
  // then the cursor of an import that names one, then the plan on what the
  // account has now.
  function planned({ file, keep_file, base_cursor }: ImportPreviewRequest & Pick<ImportRequest, "base_cursor">): ImportPlan {
    const reading = readExport(file);
    if (!reading.ok) throw refusal(400, reading.reason === "newer" ? "import_version_unsupported" : "import_file_invalid");
    const text = importedText(reading.file);
    if (!text) throw refusal(400, "import_file_invalid");
    if (base_cursor !== undefined && base_cursor !== clock) throw refusal(409, "version_conflict");
    const rules: ImportRules = {
      today,
      rides_per_day: setting("rides_per_day"),
      own_lines: setting("own_lines"),
      own_stops: setting("own_stops"),
      own_routes: setting("own_routes"),
      own_segments: setting("own_segments"),
      stops_per_route: setting("stops_per_route"),
    };
    const planning = planImport({ file: text, account: accountRows(), rules, keepFile: keep_file, newId: () => crypto.randomUUID() });
    if (!planning.ok) throw refusal(409, planning.code);
    return planning.plan;
  }

  // One transaction, as on the server: a write refused halfway leaves the
  // account as it was.
  function postImport(body: ImportRequest) {
    const plan = planned(body);
    const before = { state: structuredClone(state), clock, seals: new Map(seals) };
    try {
      for (const { id, write } of plan.lines) putLine(id, write);
      for (const { id, write } of plan.stops) putStop(id, write);
      for (const { line_id, write } of plan.line_colors) putLineColor(line_id, write);
      for (const { id, write } of plan.routes) putRoute(id, write);
      for (const { stop_a_id, stop_b_id, write } of plan.segments) putSegment(stop_a_id, stop_b_id, write);
      for (const { id, write } of plan.rides) putRide(id, write);
    } catch (error) {
      Object.assign(state, before.state);
      clock = before.clock;
      seals.clear();
      for (const [id, key] of before.seals) seals.set(id, key);
      throw error;
    }
    return { counts: plan.counts, conflicts: plan.conflicts };
  }

  function changes(since: number) {
    const after = <R extends { version: number }>(rows: R[]) => rows.filter((row) => row.version > since).sort((a, b) => a.version - b.version);
    return {
      cursor: clock,
      me: state.me.version > since ? state.me : null,
      rides: after(state.rides).map(shown),
      line_colors: after(state.lineColors),
      // A wiped pass that a ride which lives still names comes whole; any
      // other wiped row as its tombstone (the response schema keeps only that).
      wallet: after(state.wallet).map((item) =>
        item.deleted && !state.rides.some((ride) => !ride.deleted && ride.wallet_item_id === item.id) ? { id: item.id, version: item.version, deleted: true } : item,
      ),
      lines: after(state.lines),
      stops: after(state.stops),
      routes: after(state.routes),
      segments: after(state.segments),
      age_groups: after(state.ageGroups),
    };
  }

  type Input = { params: Record<string, string>; query: Record<string, unknown>; body: unknown };
  const plays: Record<string, (input: Input) => unknown> = {
    getSignedIn: () => ({ signed_in: state.signedIn }),
    getMe: () => state.me,
    putMe: ({ body }) => putMe(body as z.output<typeof MeWrite>),
    listChanges: ({ query }) => changes(query["since"] as number),
    putRide: ({ params, body }) => putRide(params["id"]!, body as RideWrite),
    deleteRide: ({ params, query }) => wipeRide(params["id"]!, query["base_version"] as number),
    putLine: ({ params, body }) => putLine(params["id"]!, body as LineWrite),
    deleteLine: ({ params, query }) => wipeLine(params["id"]!, query["base_version"] as number),
    putStop: ({ params, body }) => putStop(params["id"]!, body as StopWrite),
    deleteStop: ({ params, query }) => wipeStop(params["id"]!, query["base_version"] as number),
    putRoute: ({ params, body }) => putRoute(params["id"]!, body as RouteWrite),
    deleteRoute: ({ params, query }) => wipeRoute(params["id"]!, query["base_version"] as number),
    putSegment: ({ params, body }) => putSegment(params["stop_id"]!, params["other_stop_id"]!, body as SegmentWrite),
    deleteSegment: ({ params, query }) => wipeSegment(params["stop_id"]!, params["other_stop_id"]!, query["base_version"] as number),
    putLineColor: ({ params, body }) => putLineColor(params["line_id"]!, body as z.output<typeof LineColorWrite>),
    // The active rewards whose rule this version can read, in the order of
    // the server.
    listRewards: () =>
      state.rewards
        .filter((reward) => Reward.safeParse(reward).success)
        .sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code)),
    // In the order of the server: age groups by their place and code,
    // products by code, prices by product, age group and first day.
    getTariffs: () => {
      const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
      return {
        age_groups: [...state.tariffs.age_groups].sort((a, b) => a.sort_order - b.sort_order || byText(a.code, b.code)),
        products: [...state.tariffs.products].sort((a, b) => byText(a.code, b.code)),
        tariffs: [...state.tariffs.tariffs].sort(
          (a, b) => byText(a.product_code, b.product_code) || byText(a.age_group_code, b.age_group_code) || byText(a.valid_from, b.valid_from),
        ),
      };
    },
    getExport: () => exported(),
    previewImport: ({ body }) => {
      const { counts, conflicts } = planned(body as ImportPreviewRequest);
      return { counts, conflicts, cursor: clock };
    },
    postImport: ({ body }) => postImport(body as ImportRequest),
  };

  function answer({ method, url, body }: PlayedRequest): unknown {
    const { pathname, searchParams } = new URL(url, "http://turfer.invalid");
    if (pathname === "/v1/auth/sign-out" && method === "POST") {
      state.signedIn = false;
      return { success: true };
    }
    // As the server: it comes back to the path of a screen, and to /app for
    // anything else that was named. The address at Google is invented.
    if (pathname === "/v1/auth/sign-in/social" && method === "POST") {
      state.returnTo = returnAddress(body);
      return { url: "https://provider.example/authorize?client_id=invented", redirect: true };
    }
    // Registering, as the server's route does it (auth/sign-up.ts): the body
    // against the same schema, with the same function, then the one answer
    // for every address. Closed, the server asks the library nothing, so no
    // password is checked; open or on invitation, a password from a breach
    // is refused, whatever the address. The limits on the body and the
    // bounds of the route are not played (api/client.md, part 8).
    if (pathname === "/v1/auth/sign-up/email" && method === "POST") {
      let sent: SignUpRequest;
      try {
        sent = checkedBody(SignUpRequest, body);
      } catch (error) {
        if (error instanceof ApiError) throw refusal(error.status, error.code);
        throw error;
      }
      if (setting("registration") !== "closed" && state.breached.includes(sent.password.normalize("NFC"))) throw refusal(400, "password_breached");
      return SignUpAnswer.parse({ next: "confirm_address" });
    }
    const found = routeOf(method, pathname);
    if (!found) throw refusal(404, "not_found");
    const { spec, params } = found;
    const play = plays[spec.operationId];
    if (!play) throw new Error(`The played API does not play ${spec.operationId} (${method} ${spec.path}): add it with the rules of the server`);
    if (spec.access !== "public" && !state.signedIn) throw refusal(401, "unauthenticated");
    let input: Input;
    try {
      input = checkedInput(spec, { params, query: queryOf(searchParams), body }) as Input;
    } catch (error) {
      if (error instanceof ApiError) throw refusal(error.status, error.code);
      throw error;
    }
    // Only the fields of the route's answer, as addRoute gives them.
    return spec.response.parse(play(input));
  }

  return {
    state,
    calls,
    hooks,
    // Every write the page sent, as "PUT /v1/rides/…".
    writes: () => calls.filter((call) => call.method !== "GET").map((call) => `${call.method} ${call.url}`),
    handle(request: PlayedRequest): PlayedAnswer | "offline" {
      calls.push(request);
      const instead = hooks.before?.(request);
      if (instead !== undefined) return instead;
      let given: PlayedAnswer;
      try {
        given = { status: 200, body: answer(request) };
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        given = error.answer;
      }
      return hooks.after?.(request, given) ?? given;
    },
  };
}

export type PlayedApi = ReturnType<typeof playedApi>;

// The played API as the fetch of a page under test.
export function playedFetch(api: PlayedApi): typeof fetch {
  return async (input, init) => {
    const address = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    const request = new Request(new URL(address, "http://turfer.invalid"), init);
    const { pathname, search } = new URL(request.url);
    const text = await request.text();
    const played = { method: request.method, url: `${pathname}${search}`, ...(text === "" ? {} : { body: JSON.parse(text) as unknown }) };
    await api.hooks.wait?.(played);
    const answer = api.handle(played);
    await api.hooks.answered?.(played);
    if (answer === "offline") throw new TypeError("Failed to fetch");
    if (answer.html) return new Response(String(answer.body), { status: answer.status, headers: { "content-type": "text/html" } });
    return Response.json(answer.body, { status: answer.status });
  };
}

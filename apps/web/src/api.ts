// The web app's side of /v1: what the account holds, read once and then only
// what changed since, and the writes a screen makes. Every answer is checked
// with the same schemas as the server uses. A refusal comes back as its code,
// never as a sentence: the screen translates it.
import {
  ApiErrorBody,
  Changes,
  type ErrorCode,
  ExportFile,
  type ImportChoice,
  ImportPreview,
  ImportResult,
  Line,
  LineColor,
  type LineWrite,
  type ProfileAgeGroup,
  type Reward,
  Rewards,
  Ride,
  type RideWrite,
  Route,
  type RouteWrite,
  Segment,
  type SegmentWrite,
  Stop,
  type StopWrite,
  Tariffs,
  type WalletItem,
  pairKey,
} from "@turfer/core";

// A code of the API, or "unreachable" when no answer came at all. An answer
// that is not one of the API, such as the error page of a proxy, or one that
// does not fit its schema, is "internal_error": an answer came, so the
// connection is not what failed.
export type FailureCode = ErrorCode | "unreachable";

export class ApiFailure extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode) {
    super(code);
    this.name = "ApiFailure";
    this.code = code;
  }
}

export const failureOf = (error: unknown): FailureCode => (error instanceof ApiFailure ? error.code : "internal_error");

// Everything of the account that still exists.
export interface Book {
  rides: Ride[];
  lines: Line[];
  stops: Stop[];
  routes: Route[];
  segments: Segment[];
  wallet: WalletItem[];
  // The colour of each line that has one, by the id of the line.
  colours: Map<string, string>;
  // The age groups the Turfer chose, each from a day on.
  ageGroups: ProfileAgeGroup[];
}

// Shared data, the same for every Turfer and written only by the admin.
export interface Shared {
  rewards: Reward[];
  tariffs: Tariffs;
}

export interface Client {
  // Asks for what changed since the last time, and gives the book.
  load: () => Promise<Book>;
  book: () => Book;
  // Hears that the book changed: after a read, and after a write that came
  // through, also one whose own screen was left by then. A list on show
  // draws what the book has now. Told once for all that one answer brought;
  // gives back how to stop hearing.
  onChange: (listener: () => void) => () => void;
  // The rewards and the tariffs, read once: they change with a step of the
  // admin, not with what the Turfer does. A read that failed is tried again.
  shared: () => Promise<Shared>;
  // A ride or a product by its id, also one that was wiped: a ride keeps the
  // product it was logged with.
  ride: (id: string) => Ride | undefined;
  product: (id: string) => WalletItem | undefined;
  // The segment of two stops, in either order, also one that was wiped: a
  // pair keeps its one row, so a new write builds on the version of its
  // tombstone.
  segment: (stopId: string, otherStopId: string) => Segment | undefined;
  putRide: (id: string, write: RideWrite) => Promise<Ride>;
  wipeRide: (ride: Ride) => Promise<Ride>;
  putLine: (id: string, write: LineWrite) => Promise<Line>;
  putStop: (id: string, write: StopWrite) => Promise<Stop>;
  putRoute: (id: string, write: RouteWrite) => Promise<Route>;
  wipeRoute: (route: Route) => Promise<Route>;
  putSegment: (stopId: string, otherStopId: string, write: SegmentWrite) => Promise<Segment>;
  wipeSegment: (segment: Segment) => Promise<Segment>;
  // The colour row of a line, also one that was wiped: one per line.
  colour: (lineId: string) => LineColor | undefined;
  // The colour of a line: one per line, written on the version a screen saw
  // (baseVersion), or else on the row the account has. A screen that showed
  // a colour passes its version, so that a change from another device
  // meanwhile is a conflict and not overwritten.
  paintLine: (lineId: string, color: string, baseVersion?: number) => Promise<LineColor>;
  // The account's own data as an export file (step 3.8).
  exportFile: () => Promise<ExportFile>;
  // What an import of a file would do, and the import itself with the rides
  // of the account the Turfer chose to replace, on the versions the preview
  // showed, and on the cursor of the account that preview looked at: once
  // the account changed since, the server refuses, so an import never writes
  // anything else than its preview showed. After an import the book is read
  // again: the account changed.
  previewImport: (file: unknown, keepFile: ImportChoice[]) => Promise<ImportPreview>;
  importFile: (file: unknown, keepFile: ImportChoice[], baseCursor: number) => Promise<ImportResult>;
}

interface Versioned {
  version: number;
  deleted: boolean;
}

export function createClient(fetch: typeof window.fetch): Client {
  let cursor = 0;
  const rides = new Map<string, Ride>();
  const lines = new Map<string, Line>();
  const stops = new Map<string, Stop>();
  const routes = new Map<string, Route>();
  const segments = new Map<string, Segment>();
  const wallet = new Map<string, WalletItem>();
  const colours = new Map<string, LineColor>();
  const ageGroups = new Map<string, ProfileAgeGroup>();
  let shared: Promise<Shared> | null = null;

  // Who hears that the book changed, told once after all the rows of one
  // answer are in it.
  const listeners = new Set<() => void>();
  let telling = false;
  const changed = () => {
    if (telling) return;
    telling = true;
    queueMicrotask(() => {
      telling = false;
      for (const listener of [...listeners]) listener();
    });
  };

  // The newest version of a row wins, whichever answer brought it.
  const keep = <R extends Versioned>(rows: Map<string, R>, key: string, row: R): R => {
    const known = rows.get(key);
    if (known && known.version > row.version) return known;
    rows.set(key, row);
    if (known?.version !== row.version) changed();
    return row;
  };
  const live = <R extends Versioned>(rows: Map<string, R>) => [...rows.values()].filter((row) => !row.deleted);
  // A segment is kept by its pair of stops, in the one order of stopPair
  // (pairKey).

  async function call<T>(method: string, address: string, schema: { parse: (value: unknown) => T }, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(address, {
        method,
        headers: { accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ApiFailure("unreachable");
    }
    let answer: unknown;
    try {
      answer = await response.json();
    } catch {
      throw new ApiFailure("internal_error");
    }
    if (!response.ok) {
      const refusal = ApiErrorBody.safeParse(answer);
      throw new ApiFailure(refusal.success ? refusal.data.code : "internal_error");
    }
    return schema.parse(answer);
  }

  const book = (): Book => ({
    rides: live(rides),
    lines: live(lines),
    stops: live(stops),
    routes: live(routes),
    segments: live(segments),
    wallet: live(wallet),
    colours: new Map(live(colours).map((row) => [row.line_id, row.color])),
    ageGroups: live(ageGroups),
  });

  return {
    async load() {
      const changes = await call("GET", `/v1/changes?since=${String(cursor)}`, Changes);
      for (const ride of changes.rides) keep(rides, ride.id, ride);
      for (const line of changes.lines) keep(lines, line.id, line);
      for (const stop of changes.stops) keep(stops, stop.id, stop);
      for (const route of changes.routes) keep(routes, route.id, route);
      for (const segment of changes.segments) keep(segments, pairKey(segment.stop_a_id, segment.stop_b_id), segment);
      for (const item of changes.wallet) keep(wallet, item.id, item);
      for (const colour of changes.line_colors) keep(colours, colour.line_id, colour);
      for (const group of changes.age_groups) keep(ageGroups, group.id, group);
      // An answer that was asked before another may come after it: the
      // cursor never goes back.
      cursor = Math.max(cursor, changes.cursor);
      return book();
    },
    book,
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    shared() {
      shared ??= Promise.all([call("GET", "/v1/rewards", Rewards), call("GET", "/v1/tariffs", Tariffs)]).then(
        ([rewards, tariffs]) => ({ rewards, tariffs }),
        (error: unknown) => {
          shared = null;
          throw error;
        },
      );
      return shared;
    },
    ride: (id) => rides.get(id),
    product: (id) => wallet.get(id),
    segment: (stopId, otherStopId) => segments.get(pairKey(stopId, otherStopId)),
    putRide: async (id, write) => keep(rides, id, await call("PUT", `/v1/rides/${id}`, Ride, write)),
    wipeRide: async (ride) => keep(rides, ride.id, await call("DELETE", `/v1/rides/${ride.id}?base_version=${String(ride.version)}`, Ride)),
    putLine: async (id, write) => keep(lines, id, await call("PUT", `/v1/lines/${id}`, Line, write)),
    putStop: async (id, write) => keep(stops, id, await call("PUT", `/v1/stops/${id}`, Stop, write)),
    putRoute: async (id, write) => keep(routes, id, await call("PUT", `/v1/routes/${id}`, Route, write)),
    wipeRoute: async (route) => keep(routes, route.id, await call("DELETE", `/v1/routes/${route.id}?base_version=${String(route.version)}`, Route)),
    putSegment: async (stopId, otherStopId, write) =>
      keep(segments, pairKey(stopId, otherStopId), await call("PUT", `/v1/segments/${stopId}/${otherStopId}`, Segment, write)),
    wipeSegment: async ({ stop_a_id, stop_b_id, version }) =>
      keep(segments, pairKey(stop_a_id, stop_b_id), await call("DELETE", `/v1/segments/${stop_a_id}/${stop_b_id}?base_version=${String(version)}`, Segment)),
    colour: (lineId) => colours.get(lineId),
    exportFile: () => call("GET", "/v1/export", ExportFile),
    previewImport: (file, keepFile) => call("POST", "/v1/import/preview", ImportPreview, { file, keep_file: keepFile }),
    async importFile(file, keepFile, baseCursor) {
      const result = await call("POST", "/v1/import", ImportResult, { file, keep_file: keepFile, base_cursor: baseCursor });
      // The import is written; a reading that fails now changes nothing about
      // that, and the next screen reads again when it opens.
      await this.load().catch(() => undefined);
      return result;
    },
    async paintLine(lineId, color, baseVersion) {
      const base_version = baseVersion ?? colours.get(lineId)?.version ?? 0;
      return keep(colours, lineId, await call("PUT", `/v1/line-colors/${lineId}`, LineColor, { color, base_version }));
    },
  };
}

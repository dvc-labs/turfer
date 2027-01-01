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
  LineColorTombstone,
  type LineWrite,
  Me,
  type MeWrite,
  type ProfileAgeGroup,
  type Reward,
  Rewards,
  Ride,
  type RideWrite,
  Route,
  type RouteWrite,
  Segment,
  SegmentTombstone,
  StopWipe,
  type SegmentWrite,
  SignUpAnswer,
  type SignUpRequest,
  Stop,
  type StopWrite,
  Tariffs,
  Tombstone,
  type WalletItem,
  nameWithoutControls,
  pairKey,
  withoutControls,
} from "@turfer/core";

// A code of the API, or "unreachable" when no answer came at all, also when
// something in front of Turfer answered a redirect, which is never followed
// (answerOf). An answer
// that is not one of the API, such as the error page of a proxy, or one that
// does not fit its schema, is "internal_error": an answer came, so the
// connection is not what failed. "outdated": the answer does not fit, and
// the server runs another build than this page (build.ts). It answered, so a
// write went through; this page cannot read the answer, and a new load of
// the page can.
export type FailureCode = ErrorCode | "unreachable" | "outdated";

export class ApiFailure extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode) {
    super(code);
    this.name = "ApiFailure";
    this.code = code;
  }
}

export const failureOf = (error: unknown): FailureCode => (error instanceof ApiFailure ? error.code : "internal_error");

// Two reads a screen needs both of, at once. Promise.all fails with the read
// that fails first; when the other one finds the session gone, that one
// wins, so that the screen shows sign-in and never "cannot load", where the
// Turfer would find no way to sign in (api/client.md, part 6). A session
// that is gone is known at once, whatever the other read still does.
export async function readBoth<A, B>(one: Promise<A>, other: Promise<B>): Promise<[A, B]> {
  const failed: FailureCode[] = [];
  let signedOut: () => void = () => undefined;
  const gone = new Promise<never>((_, reject) => (signedOut = () => reject(new ApiFailure("unauthenticated"))));
  const caught = <T>(read: Promise<T>): Promise<T | undefined> =>
    read.catch((error: unknown) => {
      const code = failureOf(error);
      failed.push(code);
      if (code === "unauthenticated") signedOut();
      return undefined;
    });
  const [a, b] = await Promise.race([Promise.all([caught(one), caught(other)]), gone]);
  const why = failed.find((code) => code === "unauthenticated") ?? failed[0];
  if (why !== undefined) throw new ApiFailure(why);
  return [a as A, b as B];
}

// The name of a pass, also a wiped one that a ride still names; a pass that
// is only a tombstone has none.
// The ids a form chose for a line or a stop it makes, by what it makes
// ("line ..." or "stop ..."), lose those that are wiped since, as under the
// routes: the next try makes a new row, with an id of its own. The old id
// would meet its tombstone, a conflict on every try. An id whose row is only
// not seen stays: its write may still come through (rule 1 of the client).
export function forgetWiped(client: Pick<Client, "line" | "stop">, made: Map<string, string>): void {
  for (const [what, id] of made) {
    const row = what.startsWith("line ") ? client.line(id) : what.startsWith("stop ") ? client.stop(id) : undefined;
    if (row?.deleted) made.delete(what);
  }
}

export const passName = (item: WalletItem | Tombstone | undefined): string | undefined => (item && "name" in item ? item.name : undefined);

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
  // The settings of the account, and a change of its theme on the version
  // the page saw (sign-in.ts). The header of every screen holds them, not
  // the book: a write here tells no list. Through this client, as every
  // write of the account: once another tab signed in it sends nothing, and
  // an answer of a newer build is heard (build.ts).
  me: () => Promise<Me>;
  putMe: (write: MeWrite) => Promise<Me>;
  // A registration with e-mail and password (register.ts): the same answer
  // for every address, and no session. A write, through the same fetch, so
  // that what its answer means comes from the one table (outcome.ts).
  signUp: (request: SignUpRequest) => Promise<SignUpAnswer>;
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
  // product it was logged with. Of a wiped row only its tombstone is known,
  // except a pass that a ride still names, which comes whole.
  ride: (id: string) => Ride | Tombstone | undefined;
  product: (id: string) => WalletItem | Tombstone | undefined;
  // A line or a stop by its id, also one that was wiped.
  line: (id: string) => Line | Tombstone | undefined;
  // The number of the account's clock up to which the book is read: every
  // write of the account takes the next one.
  cursor: () => number;
  stop: (id: string) => Stop | Tombstone | undefined;
  // The segment of two stops, in either order, also one that was wiped: a
  // pair keeps its one row, so a new write builds on the version of its
  // tombstone.
  segment: (stopId: string, otherStopId: string) => Segment | SegmentTombstone | undefined;
  // A write gives the newest version the client knows of the row: the
  // answer, or a newer one that another answer brought, which can be a
  // tombstone. A wipe gives its own answer, the tombstone of this wipe, and
  // keeps the newest version in the book: an undo writes the row as the
  // screen had it on the version of this tombstone, so that a change from
  // another device since is a conflict, never overwritten (Codex on #77).
  putRide: (id: string, write: RideWrite) => Promise<Ride | Tombstone>;
  wipeRide: (ride: Ride) => Promise<Tombstone>;
  putLine: (id: string, write: LineWrite) => Promise<Line | Tombstone>;
  // A line or a stop that no live route or ride uses (in_use otherwise). The
  // server wipes the segments of a stop with it; the book hears of them at
  // the next read.
  wipeLine: (line: Line) => Promise<Tombstone>;
  putStop: (id: string, write: StopWrite) => Promise<Stop | Tombstone>;
  // The answer names the segments the server wiped with the stop, as
  // tombstones: the book keeps them, and an undo brings back those.
  wipeStop: (stop: Stop) => Promise<StopWipe>;
  putRoute: (id: string, write: RouteWrite) => Promise<Route | Tombstone>;
  wipeRoute: (route: Route) => Promise<Tombstone>;
  putSegment: (stopId: string, otherStopId: string, write: SegmentWrite) => Promise<Segment | SegmentTombstone>;
  wipeSegment: (segment: Segment) => Promise<SegmentTombstone>;
  // The colour row of a line, also one that was wiped: one per line.
  colour: (lineId: string) => LineColor | LineColorTombstone | undefined;
  // The colour of a line: one per line, written on the version of the colour
  // row a screen saw (baseVersion). A screen that saw no row passes none:
  // version 0, never the newest the client learnt since, so that a colour
  // another device chose meanwhile is a conflict and not overwritten.
  paintLine: (lineId: string, color: string, baseVersion?: number) => Promise<LineColor | LineColorTombstone>;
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
  // Whether a write is on its way, and a promise kept once none is. A page
  // that loads anew for a newer build waits for it (build.ts), so that a save
  // of more than one write, such as a new line, its stops and then the ride,
  // is never cut in half.
  writing: () => boolean;
  settled: () => Promise<void>;
}

interface Versioned {
  version: number;
  deleted: boolean;
}

// Text of a Turfer as the screens show it: without control characters and
// marks that turn text (withoutControls). The server refuses them in a write
// since the review of phase 3, but an older row can hold them. A screen then
// shows none, also inside a sentence with other text, and a write of such a
// row holds what the screen showed, which the server accepts. In the name of
// a stop each run of them is a space (nameWithoutControls): the stop keeps
// the key the server knows it by, so typing its name still finds it.
const shown = (text: string) => withoutControls(text);
const shownOrNull = (text: string | null) => (text === null ? null : withoutControls(text) || null);
const shownRide = (ride: Ride | Tombstone): Ride | Tombstone =>
  ride.deleted ? ride : { ...ride, note: shownOrNull(ride.note), vehicle_number: shownOrNull(ride.vehicle_number) };
const shownLine = (line: Line | Tombstone): Line | Tombstone => (line.deleted ? line : { ...line, public_number: shown(line.public_number).trim() });
const shownStop = (stop: Stop | Tombstone): Stop | Tombstone =>
  stop.deleted
    ? stop
    : { ...stop, name: nameWithoutControls(stop.name), municipality: stop.municipality === null ? null : nameWithoutControls(stop.municipality) || null };
const shownItem = (item: WalletItem | Tombstone): WalletItem | Tombstone => ("name" in item ? { ...item, name: shown(item.name) } : item);

// Whether the server runs another build than this page (build.ts).
export function createClient(fetch: typeof window.fetch, outdated: () => boolean = () => false): Client {
  let cursor = 0;
  const rides = new Map<string, Ride | Tombstone>();
  const lines = new Map<string, Line | Tombstone>();
  const stops = new Map<string, Stop | Tombstone>();
  const routes = new Map<string, Route | Tombstone>();
  const segments = new Map<string, Segment | SegmentTombstone>();
  const wallet = new Map<string, WalletItem | Tombstone>();
  const colours = new Map<string, LineColor | LineColorTombstone>();
  const ageGroups = new Map<string, ProfileAgeGroup | Tombstone>();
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
  // An answer kept in the book, given back as it came: the answer to a wipe.
  const kept = <R extends Versioned, A extends R>(rows: Map<string, R>, key: string, answer: A): A => {
    keep(rows, key, answer);
    return answer;
  };
  const live = <R extends Versioned>(rows: Map<string, R>) =>
    [...rows.values()].filter((row): row is Exclude<R, { deleted: true }> => !row.deleted);
  // A segment is kept by its pair of stops, in the one order of stopPair
  // (pairKey).

  // The writes on their way. Only once the task that ended the last one is
  // over is the client settled: the next write of a save starts in that same
  // task, after the answer before it.
  let writes = 0;
  const waiting: (() => void)[] = [];
  const settle = () =>
    setTimeout(() => {
      if (writes === 0) for (const done of waiting.splice(0)) done();
    }, 0);

  async function call<T>(method: string, address: string, schema: { parse: (value: unknown) => T }, body?: unknown): Promise<T> {
    if (method === "GET") return answerOf(method, address, schema, body);
    writes++;
    try {
      return await answerOf(method, address, schema, body);
    } finally {
      if (--writes === 0) settle();
    }
  }

  async function answerOf<T>(method: string, address: string, schema: { parse: (value: unknown) => T }, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(address, {
        method,
        // The API never redirects: a redirect comes from something in front
        // of Turfer, and a browser follows a 307 or a 308 with the same
        // request, body and all, also a password (the first external review
        // of turfer#117). So none is followed: the fetch fails, as without an
        // answer.
        redirect: "error",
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
    try {
      return schema.parse(answer);
    } catch {
      throw new ApiFailure(outdated() ? "outdated" : "internal_error");
    }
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
      for (const ride of changes.rides) keep(rides, ride.id, shownRide(ride));
      for (const line of changes.lines) keep(lines, line.id, shownLine(line));
      for (const stop of changes.stops) keep(stops, stop.id, shownStop(stop));
      for (const route of changes.routes) keep(routes, route.id, route);
      for (const segment of changes.segments) keep(segments, pairKey(segment.stop_a_id, segment.stop_b_id), segment);
      for (const item of changes.wallet) keep(wallet, item.id, shownItem(item));
      for (const colour of changes.line_colors) keep(colours, colour.line_id, colour);
      for (const group of changes.age_groups) keep(ageGroups, group.id, group);
      // An answer that was asked before another may come after it: the
      // cursor never goes back.
      cursor = Math.max(cursor, changes.cursor);
      return book();
    },
    book,
    me: () => call("GET", "/v1/me", Me),
    putMe: (write) => call("PUT", "/v1/me", Me, write),
    signUp: (request) => call("POST", "/v1/auth/sign-up/email", SignUpAnswer, request),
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
    line: (id) => lines.get(id),
    cursor: () => cursor,
    stop: (id) => stops.get(id),
    segment: (stopId, otherStopId) => segments.get(pairKey(stopId, otherStopId)),
    putRide: async (id, write) => keep(rides, id, await call("PUT", `/v1/rides/${id}`, Ride, write)),
    wipeRide: async (ride) => kept(rides, ride.id, await call("DELETE", `/v1/rides/${ride.id}?base_version=${String(ride.version)}`, Tombstone)),
    putLine: async (id, write) => keep(lines, id, await call("PUT", `/v1/lines/${id}`, Line, write)),
    wipeLine: async (line) => kept(lines, line.id, await call("DELETE", `/v1/lines/${line.id}?base_version=${String(line.version)}`, Tombstone)),
    putStop: async (id, write) => keep(stops, id, await call("PUT", `/v1/stops/${id}`, Stop, write)),
    wipeStop: async (stop) => {
      const answer = await call("DELETE", `/v1/stops/${stop.id}?base_version=${String(stop.version)}`, StopWipe);
      for (const segment of answer.segments) keep(segments, pairKey(segment.stop_a_id, segment.stop_b_id), segment);
      keep(stops, stop.id, { id: answer.id, version: answer.version, deleted: answer.deleted });
      return answer;
    },
    putRoute: async (id, write) => keep(routes, id, await call("PUT", `/v1/routes/${id}`, Route, write)),
    wipeRoute: async (route) => kept(routes, route.id, await call("DELETE", `/v1/routes/${route.id}?base_version=${String(route.version)}`, Tombstone)),
    putSegment: async (stopId, otherStopId, write) =>
      keep(segments, pairKey(stopId, otherStopId), await call("PUT", `/v1/segments/${stopId}/${otherStopId}`, Segment, write)),
    wipeSegment: async ({ stop_a_id, stop_b_id, version }) =>
      kept(segments, pairKey(stop_a_id, stop_b_id), await call("DELETE", `/v1/segments/${stop_a_id}/${stop_b_id}?base_version=${String(version)}`, SegmentTombstone)),
    colour: (lineId) => colours.get(lineId),
    writing: () => writes > 0,
    settled: () =>
      new Promise((resolve) => {
        waiting.push(resolve);
        if (writes === 0) settle();
      }),
    exportFile: () => call("GET", "/v1/export", ExportFile),
    previewImport: (file, keepFile) => call("POST", "/v1/import/preview", ImportPreview, { file, keep_file: keepFile }),
    async importFile(file, keepFile, baseCursor) {
      const result = await call("POST", "/v1/import", ImportResult, { file, keep_file: keepFile, base_cursor: baseCursor });
      // The import is written; a reading that fails now changes nothing about
      // that, and the next screen reads again when it opens.
      await this.load().catch(() => undefined);
      return result;
    },
    async paintLine(lineId, color, baseVersion = 0) {
      return keep(colours, lineId, await call("PUT", `/v1/line-colors/${lineId}`, LineColor, { color, base_version: baseVersion }));
    },
  };
}

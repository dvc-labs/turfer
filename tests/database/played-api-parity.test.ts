// The played API (tests/web/played-api.ts) stands in for the server in every
// test of a screen. A green screen test proves only what the played API
// proves, so it must answer as the server does. Each scenario here is one
// series of requests, sent to the real server on a real Postgres and to the
// played API, and every answer is compared: the status and the code of a
// refusal, the whole body of an answer that is taken, versions included, and
// at the end everything the account holds (/v1/changes since 0). A rule of
// /v1 that changes without the played API, or the other way round, fails
// here.
//
// The ten differences that review 3.5b found (2026-12-23) are the first
// scenarios; the others cover the writes the screens make. A scenario may
// start with rows the played API does not write itself, such as a route or
// a wiped line: the server makes them, and the played API starts with the
// rows the server gave. All data is made up.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { stopPair } from "@turfer/core";
import { routes as serverRoutes } from "../../apps/server/src/api/openapi.ts";
import { TestClock } from "../../apps/server/src/clock.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PlayedAnswer, type PlayedSettings, type PlayedState, playedApi, playedOperations } from "../web/played-api.ts";
import { origin } from "./google.ts";
import { type Turfer, type Turfers, startTurfers } from "./turfers.ts";

let world: Turfers;

// 11:00 on 20 December 2026 in Brussels, on both.
const clock = new TestClock("2026-12-20T10:00:00Z");
const today = "2026-12-20";

beforeAll(async () => {
  world = await startTurfers(clock);
});

afterAll(() => world.close());

type Lazy<T> = T | (() => T);
const now = <T>(value: Lazy<T>): T => (typeof value === "function" ? (value as () => T)() : value);

interface Step {
  method: "GET" | "POST" | "PUT" | "DELETE";
  url: Lazy<string>;
  body?: Lazy<unknown>;
  // Sent without the session cookie, as after signing out in another tab.
  signedOut?: true;
  // Sent to a server whose note keys cannot open the notes it had before,
  // as after a key was rotated away, and that seals new notes with its own.
  otherNoteKeys?: true;
}

// The ids of a scenario, the same on both sides, and the versions each side
// saw in its own answers, to write on.
type Ids = (name: string) => string;
interface Seen {
  // The latest version of a row, by the name of its id.
  (name: string): number;
  // Of the colour of a line, by the name of the line.
  colour: (line: string) => number;
  // Of the segment between two stops, by their names, in either order.
  segment: (stop: string, otherStop: string) => number;
  me: () => number;
  // The cursor of the account in the latest answer that named one: of
  // /v1/changes, or of the preview of an import.
  cursor: () => number;
}

interface Scenario {
  name: string;
  // Settings in the database, as the admin set them after what was given.
  settings?: PlayedSettings;
  // What the account holds before: written on the server, and handed to the
  // played API as the rows the server gave.
  given?: (id: Ids, seen: Seen) => Step[];
  steps: (id: Ids, seen: Seen) => Step[];
}

function seenOf(id: Ids) {
  const versions = new Map<string, number>();
  const seen: Seen = Object.assign((name: string) => versions.get(id(name)) ?? 0, {
    colour: (line: string) => versions.get(`colour ${id(line)}`) ?? 0,
    segment: (stop: string, otherStop: string) => versions.get(`segment ${stopPair(id(stop), id(otherStop)).join(" ")}`) ?? 0,
    me: () => versions.get("me") ?? 0,
    cursor: () => versions.get("cursor") ?? 0,
  });
  const note = (body: unknown) => {
    const row = body as { id?: string; line_id?: string; color?: string; theme?: string; stop_a_id?: string; stop_b_id?: string; version?: number; cursor?: number };
    if (typeof row.cursor === "number") versions.set("cursor", row.cursor);
    if (typeof row.version !== "number") return;
    if (row.theme !== undefined) versions.set("me", row.version);
    // A colour is known by its line, also its tombstone, which has no colour.
    else if (row.line_id && row.id === undefined) versions.set(`colour ${row.line_id}`, row.version);
    else if (row.stop_a_id && row.stop_b_id) versions.set(`segment ${row.stop_a_id} ${row.stop_b_id}`, row.version);
    else if (row.id) versions.set(row.id, row.version);
  };
  return { seen, note };
}

interface Outcome {
  step: string;
  status: number;
  code?: string | undefined;
  body?: unknown;
}

interface Difference {
  step: string;
  server: string;
  played?: string;
  fields?: Record<string, { server: unknown; played: unknown }>;
}

const json = (value: unknown): unknown => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const outcomeOf = (step: string, status: number, body: unknown): Outcome =>
  status >= 400 ? { step, status, code: (body as { code?: string }).code } : { step, status, body };

const everything: Step = { method: "GET", url: "/v1/changes?since=0" };

const otherNoteKey = "invented-other-note-key-0123456789abcdefghijk";

// The rows the server gave for what was given, in the shape of the played
// state, by the address that wrote them.
function given(rows: { url: string; body: unknown }[]): Partial<PlayedState> {
  const state = { lines: [], stops: [], routes: [], segments: [], lineColors: [], rides: [], wallet: [] } as unknown as Record<string, { [key: string]: unknown }[]>;
  const into: Record<string, [string, (row: Record<string, unknown>) => string]> = {
    lines: ["lines", (row) => String(row["id"])],
    stops: ["stops", (row) => String(row["id"])],
    routes: ["routes", (row) => String(row["id"])],
    segments: ["segments", (row) => `${String(row["stop_a_id"])} ${String(row["stop_b_id"])}`],
    "line-colors": ["lineColors", (row) => String(row["line_id"])],
    rides: ["rides", (row) => String(row["id"])],
    // The played API does not play the wallet; a pass is only given.
    wallet: ["wallet", (row) => String(row["id"])],
  };
  let me: unknown;
  for (const { url, body } of rows) {
    const resource = new URL(url, "http://turfer.invalid").pathname.split("/")[2] ?? "";
    if (resource === "me") {
      me = body;
      continue;
    }
    const [key, keyOf] = into[resource] ?? [];
    if (!key || !keyOf) throw new Error(`No played rows for ${url}`);
    // The wipe of a stop names the segments it took along: those are wiped
    // too, and the stop itself is its tombstone. The played API does not
    // know them as taken along by that wipe, so a scenario wipes a stop with
    // segments in its steps, never in what is given.
    const { segments: tookAlong, ...row } = body as Record<string, unknown>;
    if (key === "stops" && Array.isArray(tookAlong)) {
      for (const segment of tookAlong as Record<string, unknown>[]) {
        const at = state["segments"]!.findIndex((known) => known["stop_a_id"] === segment["stop_a_id"] && known["stop_b_id"] === segment["stop_b_id"]);
        if (at >= 0) state["segments"]![at] = { ...state["segments"]![at], ...segment };
      }
    }
    const list = state[key]!;
    const at = list.findIndex((known) => keyOf(known) === keyOf(row));
    // A wipe answers with the tombstone only. The database keeps what the row
    // held, such as the stops of a wiped route that a ride still took, so
    // the played rows keep it too; a wiped ride keeps no note or number.
    const wiped = row["deleted"] === true ? { ...(key === "rides" ? { note: null, note_unreadable: false, vehicle_number: null } : {}), ...row } : row;
    // A tombstone holds nothing of the row: one for a row the played API
    // never got would leave it without its fields.
    if (at < 0 && row["deleted"] === true) throw new Error(`A given wipe of a row that was never given: ${url}`);
    if (at < 0) list.push(row);
    else list[at] = row["deleted"] === true ? { ...list[at], ...wiped } : row;
  }
  return { ...(state as unknown as Partial<PlayedState>), ...(me ? { me: me as PlayedState["me"] } : {}) };
}

async function onServer(scenario: Scenario, id: Ids) {
  const t: Turfer = await world.turfer();
  const otherKeys = world.appWith({ GOOGLE_ALLOWED_SUB: "200000000000000000000", NOTE_KEYS: `2:${otherNoteKey}` });
  const settings = Object.entries(scenario.settings ?? {});
  const { seen, note } = seenOf(id);
  const send = async (step: Step) => {
    const app = step.otherNoteKeys ? otherKeys : t.app;
    const body = now(step.body);
    const response = await app.inject({
      method: step.method,
      url: now(step.url),
      headers: step.signedOut ? { origin } : t.headers(),
      ...(body === undefined ? {} : { payload: body as object }),
    });
    const answer: unknown = response.body === "" ? {} : response.json();
    if (response.statusCode < 400) note(answer);
    return { status: response.statusCode, body: answer };
  };
  try {
    const givenRows: { url: string; body: unknown }[] = [];
    for (const step of scenario.given?.(id, seen) ?? []) {
      const url = now(step.url);
      const { status, body } = await send({ ...step, url });
      expect(status, `given: ${step.method} ${url}`).toBe(200);
      givenRows.push({ url, body });
    }
    // The settings hold from here: what was given was there before the
    // admin set them, as rides on a day before its limit was lowered.
    for (const [key, value] of settings) {
      await world.env.owner.query("insert into app.setting (key, value) values ($1, $2::jsonb)", [key, JSON.stringify(value)]);
    }
    const outcomes: Outcome[] = [];
    for (const step of [...scenario.steps(id, seen), everything]) {
      const url = now(step.url);
      const { status, body } = await send({ ...step, url });
      outcomes.push(outcomeOf(`${step.method} ${url}`, status, body));
    }
    return { outcomes, givenRows };
  } finally {
    for (const [key] of settings) await world.env.owner.query("delete from app.setting where key = $1", [key]);
  }
}

function onPlayed(scenario: Scenario, id: Ids, givenRows: { url: string; body: unknown }[]): Outcome[] {
  const api = playedApi({ today, ...given(givenRows), ...(scenario.settings ? { settings: scenario.settings } : {}) });
  const { seen, note } = seenOf(id);
  for (const row of givenRows) note(row.body);
  return [...scenario.steps(id, seen), everything].map((step) => {
    const url = now(step.url);
    const body = json(now(step.body));
    api.state.signedIn = !step.signedOut;
    api.state.noteKey = step.otherNoteKeys ? "other" : "own";
    const answer = api.handle({ method: step.method, url, ...(body === undefined ? {} : { body }) }) as PlayedAnswer;
    const answered = json(answer.body);
    if (answer.status < 400) note(answered);
    return outcomeOf(`${step.method} ${url}`, answer.status, answered);
  });
}

// Where the two differ, step by step: the answers as status and code, and of
// two bodies only the fields that differ, so that a failure reads at once.
function differences(server: Outcome[], played: Outcome[]): Difference[] {
  const short = (outcome: Outcome | undefined) => (outcome ? `${String(outcome.status)} ${outcome.code ?? ""}`.trim() : "nothing");
  const fields = (a: unknown, b: unknown) => {
    const left = (a ?? {}) as Record<string, unknown>;
    const right = (b ?? {}) as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])];
    return Object.fromEntries(
      keys.filter((key) => !isDeepStrictEqual(left[key], right[key])).map((key) => [key, { server: left[key], played: right[key] }]),
    );
  };
  return server.flatMap((answer, i): Difference[] => {
    const other = played[i];
    if (isDeepStrictEqual(answer, other)) return [];
    const step = `${String(i + 1)}. ${answer.step}`;
    if (answer.status !== other?.status || answer.code !== other.code) return [{ step, server: short(answer), played: short(other) }];
    return [{ step, server: short(answer), fields: fields(answer.body, other.body) }];
  });
}

// An import makes rows with ids of the server's own choosing, on both sides
// another. Each id that no step named becomes "new 1", "new 2" and so on, in
// the order it first shows: the same row on both sides, as long as both
// write in the same order. Every other id stays as it is.
// A segment keeps its two stops in the order of their ids (stopPair): for
// two new stops that order is a toss of the ids, so it is put right by name.
function named(outcomes: Outcome[], known: ReadonlySet<string>): Outcome[] {
  const made = new Map<string, string>();
  const text = JSON.stringify(outcomes).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (uuid) =>
    known.has(uuid) ? uuid : (made.get(uuid) ?? made.set(uuid, `new ${String(made.size + 1)}`).get(uuid)!),
  );
  return JSON.parse(text, (_key, value: unknown) => {
    const pair = value as { stop_a_id?: unknown; stop_b_id?: unknown } | null;
    if (typeof pair?.stop_a_id !== "string" || typeof pair.stop_b_id !== "string") return value;
    if (!pair.stop_a_id.startsWith("new ") || !pair.stop_b_id.startsWith("new ")) return value;
    const [a, b] = [pair.stop_a_id, pair.stop_b_id].sort();
    return { ...pair, stop_a_id: a, stop_b_id: b };
  }) as Outcome[];
}

function compare(scenarios: Scenario[]) {
  for (const scenario of scenarios) {
    it(scenario.name, async () => {
      const ids = new Map<string, string>();
      const id: Ids = (name) => ids.get(name) ?? ids.set(name, randomUUID()).get(name) ?? "";
      const { outcomes: serverOutcomes, givenRows } = await onServer(scenario, id);
      const known = new Set(ids.values());
      const server = named(serverOutcomes, known);
      const played = named(onPlayed(scenario, id, givenRows), known);
      expect(differences(server, played), "where the played API answers otherwise than the server").toEqual([]);
      expect(played).toEqual(server);
    });
  }
}

// What a screen writes, with made-up values.
const line = (number = "70a", mode = "bus", base_version = 0) => ({ public_number: number, mode, base_version });
const stop = (name: string, municipality: string | null = null, base_version = 0) => ({ name, municipality, base_version });
const put = (url: Lazy<string>, body: Lazy<unknown>, extra: Partial<Step> = {}): Step => ({ method: "PUT", url, body, ...extra });
// A registration as the screen to register sends it (register.ts), with
// made-up values, and the changes a scenario makes to it.
const registration = (changes: Record<string, unknown> = {}) => ({
  email: "invented.person@example.com",
  password: "a sentence of my own",
  locale: "nl",
  accepted_terms: true,
  at_least_13: true,
  ...changes,
});
const signUp = (body: unknown, extra: Partial<Step> = { signedOut: true }): Step => ({ method: "POST", url: "/v1/auth/sign-up/email", body, ...extra });
const wipe = (url: string, version: Lazy<number | string>, extra: Partial<Step> = {}): Step => ({
  method: "DELETE",
  url: () => `${url}?base_version=${String(now(version))}`,
  ...extra,
});

// A line and two stops, made the way the ride form makes them.
const network = (id: Ids, l = "line"): Step[] => [
  put(`/v1/lines/${id(l)}`, line()),
  put(`/v1/stops/${id("brug")}`, stop("Teststad Brug")),
  put(`/v1/stops/${id("park")}`, stop("Teststad Park")),
];

function ride(id: Ids, overrides: Record<string, unknown> = {}) {
  return {
    service_date: "2026-12-14",
    line_id: id("line"),
    route_id: null,
    from_stop_id: id("brug"),
    to_stop_id: id("park"),
    planned_departure: null,
    planned_arrival: null,
    departure_delay_min: null,
    arrival_delay_min: null,
    distance_m: null,
    detour: false,
    vehicle_number: null,
    wallet_item_id: null,
    note: null,
    base_version: 0,
    ...overrides,
  };
}

// A route of the line through the stops named, in that order; and what a
// segment between two stops knows.
const routeBody = (id: Ids, stops: string[], overrides: Record<string, unknown> = {}) => ({
  line_id: id("line"),
  stop_ids: stops.map(id),
  base_version: 0,
  ...overrides,
});
const segmentUrl = (id: Ids, stop: string, otherStop: string) => `/v1/segments/${id(stop)}/${id(otherStop)}`;
const segment = (distance_m: number | null, duration_s: number | null, base_version = 0) => ({ distance_m, duration_s, base_version });

describe("the ten differences of review 3.5b", () => {
  compare([
    {
      name: "a wipe without base_version, or with one that is no version",
      steps: (id, seen) => [
        ...network(id),
        put(`/v1/rides/${id("ride")}`, ride(id)),
        { method: "DELETE", url: `/v1/rides/${id("ride")}` },
        { method: "DELETE", url: `/v1/rides/${id("unknown")}` },
        { method: "DELETE", url: `/v1/rides/${id("ride")}?base_version=0` },
        { method: "DELETE", url: `/v1/rides/${id("ride")}?base_version=abc` },
        { method: "DELETE", url: `/v1/rides/${id("ride")}?base_version=1.5` },
        { method: "DELETE", url: () => `/v1/rides/${id("ride")}?base_version=${String(seen("ride"))}&base_version=${String(seen("ride"))}` },
        wipe(`/v1/rides/${id("ride")}`, () => seen("ride")),
        { method: "DELETE", url: `/v1/rides/${id("ride")}` },
        wipe(`/v1/rides/${id("ride")}`, 1),
      ],
    },
    {
      name: "the changes without since, or with a since that is no number",
      steps: (id) => [
        ...network(id),
        { method: "GET", url: "/v1/changes" },
        { method: "GET", url: "/v1/changes?since=" },
        { method: "GET", url: "/v1/changes?since=abc" },
        { method: "GET", url: "/v1/changes?since=-1" },
        { method: "GET", url: "/v1/changes?since=1.5" },
        { method: "GET", url: "/v1/changes?since=2&since=2" },
        { method: "GET", url: "/v1/changes?since=3" },
      ],
    },
    {
      name: "a day before the first one with a note that is too long, and each alone",
      steps: (id) => [
        ...network(id),
        put(`/v1/rides/${id("both")}`, ride(id, { service_date: "2026-11-30", note: "Een notitie die echt veel te lang is" })),
        put(`/v1/rides/${id("early")}`, ride(id, { service_date: "2026-11-30" })),
        put(`/v1/rides/${id("long")}`, ride(id, { note: "Een notitie die echt veel te lang is" })),
        put(`/v1/rides/${id("same")}`, ride(id, { to_stop_id: id("brug") })),
        put(`/v1/rides/${id("same-early")}`, ride(id, { service_date: "2026-11-30", to_stop_id: id("brug") })),
      ],
    },
    {
      name: "a ride on a route of another line",
      given: (id) => [
        ...network(id),
        put(`/v1/lines/${id("other")}`, line("71")),
        put(`/v1/routes/${id("route")}`, { line_id: id("other"), stop_ids: [id("brug"), id("park")], base_version: 0 }),
      ],
      steps: (id, seen) => [
        put(`/v1/rides/${id("wrong")}`, ride(id, { route_id: id("route") })),
        put(`/v1/rides/${id("right")}`, ride(id, { line_id: id("other"), route_id: id("route"), planned_departure: "08:00" })),
        // Moved to another line, with the route it had.
        put(`/v1/rides/${id("right")}`, () => ride(id, { route_id: id("route"), planned_departure: "08:00", base_version: seen("right") })),
        // A departure that is taken, and a route of another line.
        put(`/v1/rides/${id("both")}`, ride(id, { route_id: id("route"), planned_departure: "08:00" })),
      ],
    },
    {
      name: "a colour for a line that was wiped",
      given: (id, seen) => [put(`/v1/lines/${id("line")}`, line()), wipe(`/v1/lines/${id("line")}`, () => seen("line"))],
      steps: (id) => [
        put(`/v1/line-colors/${id("line")}`, { color: "#E40521", base_version: 0 }),
        put(`/v1/line-colors/${id("unknown")}`, { color: "#E40521", base_version: 0 }),
      ],
    },
    {
      name: "the same theme on an old version",
      steps: (_id, seen) => [
        { method: "GET", url: "/v1/me" },
        put("/v1/me", () => ({ theme: "light", base_version: seen.me() })),
        put("/v1/me", { theme: "light", base_version: 1 }),
        put("/v1/me", { theme: "dark", base_version: 1 }),
        put("/v1/me", () => ({ theme: "dark", base_version: seen.me() })),
      ],
    },
    {
      name: "no session, with input that is right and with input that is wrong",
      steps: (id) => [
        { method: "GET", url: "/v1/session", signedOut: true },
        { method: "GET", url: "/v1/me", signedOut: true },
        put(`/v1/rides/${id("ride")}`, ride(id), { signedOut: true }),
        put(`/v1/rides/${id("ride")}`, { ...ride(id), base_version: "nul" }, { signedOut: true }),
        put(`/v1/rides/${id("ride")}`, ride(id, { service_date: "2026-11-30" }), { signedOut: true }),
        put("/v1/rides/not-an-id", ride(id), { signedOut: true }),
        { method: "DELETE", url: `/v1/rides/${id("ride")}`, signedOut: true },
        { method: "GET", url: "/v1/changes", signedOut: true },
        { method: "GET", url: "/v1/changes?since=0", signedOut: true },
        put("/v1/me", { theme: "dark", base_version: 1 }, { signedOut: true }),
        { method: "GET", url: "/v1/rewards", signedOut: true },
        { method: "GET", url: "/v1/tariffs", signedOut: true },
        { method: "GET", url: "/v1/nothing", signedOut: true },
        { method: "GET", url: "/v1/session" },
      ],
    },
    // Registering (step 4.1), while registration is closed, as it stays
    // until step 4.2: the one answer for every address, or the code of a
    // field, in the order of the server's schema. Open or on invitation the
    // server asks the service for breaches, which this world does not play
    // (api/client.md, part 8).
    {
      name: "registering while registration is closed: the one answer, or the code of a field",
      steps: () => [
        signUp(registration()),
        signUp(registration({ email: "Invented.Person@Example.COM" })),
        signUp(registration(), {}),
        signUp(registration({ password: "seven77" })),
        signUp(registration({ password: "p".repeat(129) })),
        signUp(registration({ password: `${"cafe\u0301".repeat(32)}` })),
        signUp(registration({ password: "seven77", locale: "es" })),
        signUp(registration({ accepted_terms: false })),
        signUp(registration({ at_least_13: "true" })),
        signUp(registration({ locale: "es" })),
        signUp(registration({ email: `${"a".repeat(243)}@example.com` })),
        signUp(registration({ email: "no-address" })),
        signUp(registration({ name: "<b>x</b>", image: "https://elders.example/x.png", callbackURL: "//elders.example" })),
        signUp([]),
      ],
    },
    {
      name: "the limits on lines and stops of one's own",
      settings: { own_lines: 2, own_stops: 2 },
      given: (id, seen) => [
        put(`/v1/lines/${id("first")}`, line("1")),
        put(`/v1/lines/${id("wiped")}`, line("2")),
        wipe(`/v1/lines/${id("wiped")}`, () => seen("wiped")),
      ],
      steps: (id, seen) => [
        put(`/v1/lines/${id("second")}`, line("3")),
        put(`/v1/lines/${id("third")}`, line("4")),
        // The same write sent again still gets its answer, and a change is no new line.
        put(`/v1/lines/${id("first")}`, line("1")),
        put(`/v1/lines/${id("first")}`, () => line("1a", "bus", seen("first"))),
        // A wiped line that comes back needs room too.
        put(`/v1/lines/${id("wiped")}`, () => line("2", "bus", seen("wiped"))),
        put(`/v1/stops/${id("a")}`, stop("Teststad Brug")),
        put(`/v1/stops/${id("b")}`, stop("Teststad Park")),
        put(`/v1/stops/${id("c")}`, stop("Teststad Kerk")),
        // A taken name is said before a full account.
        put(`/v1/stops/${id("d")}`, stop("teststad brug")),
      ],
    },
    {
      name: "a note the server cannot open, kept when a write leaves it out",
      steps: (id, seen) => [
        ...network(id),
        put(`/v1/rides/${id("ride")}`, ride(id, { note: "Ruit stond open in tram" })),
        put(`/v1/rides/${id("plain")}`, ride(id, { planned_departure: "08:15" })),
        { ...everything, otherNoteKeys: true },
        put(`/v1/rides/${id("ride")}`, () => ride(id, { vehicle_number: "4021", base_version: seen("ride") }), { otherNoteKeys: true }),
        // The same write again, on the version it built on.
        put(`/v1/rides/${id("ride")}`, () => ride(id, { vehicle_number: "4021", base_version: seen("ride") - 1 }), { otherNoteKeys: true }),
        everything,
        wipe(`/v1/rides/${id("ride")}`, () => seen("ride"), { otherNoteKeys: true }),
        put(`/v1/rides/${id("ride")}`, () => ride(id, { vehicle_number: "4021", base_version: seen("ride") }), { otherNoteKeys: true }),
        // A new note replaces it, sealed with the key that writes.
        put(`/v1/rides/${id("ride")}`, () => ride(id, { note: "Nieuwe notitie", base_version: seen("ride") }), { otherNoteKeys: true }),
        { ...everything, otherNoteKeys: true },
      ],
    },
    // Codex on #77: a wiped pass comes whole while a ride that lives names
    // it. A write or wipe of such a ride gives the pass a new version, so
    // that a device reading only what changed hears of its other form.
    {
      name: "a wiped pass that a ride names, as that ride is wiped, brought back and changed",
      given: (id, seen) => [
        ...network(id),
        put(`/v1/wallet/${id("pass")}`, { name: "Winterpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2027-02-28", minimum_rides: 10, base_version: 0 }),
        put(`/v1/rides/${id("ride")}`, ride(id, { wallet_item_id: id("pass") })),
        wipe(`/v1/wallet/${id("pass")}`, () => seen("pass")),
      ],
      steps: (id, seen) => [
        everything,
        wipe(`/v1/rides/${id("ride")}`, () => seen("ride")),
        { method: "GET", url: () => `/v1/changes?since=${String(seen.cursor())}` },
        put(`/v1/rides/${id("ride")}`, () => ride(id, { wallet_item_id: id("pass"), base_version: seen("ride") })),
        { method: "GET", url: () => `/v1/changes?since=${String(seen.cursor())}` },
        put(`/v1/rides/${id("new")}`, ride(id, { planned_departure: "09:00", wallet_item_id: id("pass") })),
        put(`/v1/rides/${id("ride")}`, () => ride(id, { base_version: seen("ride") })),
        { method: "GET", url: () => `/v1/changes?since=${String(seen.cursor())}` },
      ],
    },
    {
      name: "a product that does not exist on a day that is full",
      settings: { rides_per_day: 1 },
      steps: (id) => [
        ...network(id),
        put(`/v1/rides/${id("first")}`, ride(id)),
        put(`/v1/rides/${id("full")}`, ride(id, { wallet_item_id: id("product") })),
        put(`/v1/rides/${id("other-day")}`, ride(id, { service_date: "2026-12-15", wallet_item_id: id("product") })),
        put(`/v1/rides/${id("unknown-line")}`, ride(id, { service_date: "2026-12-16", line_id: id("nothing") })),
        put(`/v1/rides/${id("unknown-line-full")}`, ride(id, { line_id: id("nothing") })),
      ],
    },
  ]);
});

describe("the writes of the screens", () => {
  compare([
    {
      name: "a ride made, sent again, changed, wiped and brought back",
      steps: (id, seen) => [
        ...network(id),
        put(`/v1/rides/${id("ride")}`, ride(id, { planned_departure: "07:42", distance_m: 4200, note: "Ruit stond open" })),
        put(`/v1/rides/${id("ride")}`, ride(id, { planned_departure: "07:42", distance_m: 4200, note: "Ruit stond open" })),
        put(`/v1/rides/${id("ride")}`, () => ride(id, { planned_departure: "07:42", vehicle_number: "4021", base_version: seen("ride") })),
        // An old version: the same as now is the same answer, another is a conflict.
        put(`/v1/rides/${id("ride")}`, () => ride(id, { planned_departure: "07:42", vehicle_number: "4021", base_version: seen("ride") - 1 })),
        put(`/v1/rides/${id("ride")}`, () => ride(id, { planned_departure: "07:43", base_version: seen("ride") - 1 })),
        wipe(`/v1/rides/${id("ride")}`, () => seen("ride") - 1),
        wipe(`/v1/rides/${id("ride")}`, () => seen("ride")),
        wipe(`/v1/rides/${id("ride")}`, () => seen("ride")),
        // A write on the tombstone with an old version, and then with its own.
        put(`/v1/rides/${id("ride")}`, () => ride(id, { planned_departure: "07:42", vehicle_number: "4021", base_version: seen("ride") - 1 })),
        put(`/v1/rides/${id("ride")}`, () => ride(id, { planned_departure: "07:42", base_version: seen("ride") })),
        put(`/v1/rides/${id("never")}`, ride(id, { base_version: 4 })),
        wipe(`/v1/rides/${id("never")}`, 1),
      ],
    },
    {
      name: "the rules of a ride",
      settings: { rides_per_day: 2 },
      given: (id, seen) => [
        ...network(id),
        put(`/v1/lines/${id("wiped-line")}`, line("9")),
        wipe(`/v1/lines/${id("wiped-line")}`, () => seen("wiped-line")),
        put(`/v1/stops/${id("wiped-stop")}`, stop("Teststad Kerk")),
        wipe(`/v1/stops/${id("wiped-stop")}`, () => seen("wiped-stop")),
        put(`/v1/routes/${id("route")}`, { line_id: id("line"), stop_ids: [id("brug"), id("park")], base_version: 0 }),
      ],
      steps: (id, seen) => [
        put(`/v1/rides/${id("tomorrow")}`, ride(id, { service_date: "2026-12-21" })),
        put(`/v1/rides/${id("today")}`, ride(id, { service_date: today, planned_departure: "08:00", route_id: id("route") })),
        put(`/v1/rides/${id("taken")}`, ride(id, { service_date: today, planned_departure: "08:00" })),
        put(`/v1/rides/${id("second")}`, ride(id, { service_date: today, planned_departure: "09:00" })),
        put(`/v1/rides/${id("third")}`, ride(id, { service_date: today, planned_departure: "10:00" })),
        // A ride that stays on its day, changed, needs no room.
        put(`/v1/rides/${id("second")}`, () => ride(id, { service_date: today, planned_departure: "09:05", base_version: seen("second") })),
        // A wiped ride frees its place and its time.
        wipe(`/v1/rides/${id("today")}`, () => seen("today")),
        put(`/v1/rides/${id("taken")}`, ride(id, { service_date: today, planned_departure: "08:00" })),
        // Back from a wipe, it needs both again.
        put(`/v1/rides/${id("today")}`, () => ride(id, { service_date: today, planned_departure: "08:00", base_version: seen("today") })),
        // Moved to a day that is full.
        put(`/v1/rides/${id("moved")}`, ride(id, { service_date: "2026-12-19" })),
        put(`/v1/rides/${id("moved")}`, () => ride(id, { service_date: today, base_version: seen("moved") })),
        put(`/v1/rides/${id("gone-line")}`, ride(id, { service_date: "2026-12-18", line_id: id("wiped-line") })),
        put(`/v1/rides/${id("gone-stop")}`, ride(id, { service_date: "2026-12-18", to_stop_id: id("wiped-stop") })),
        put(`/v1/rides/${id("no-route")}`, ride(id, { service_date: "2026-12-18", route_id: id("nothing") })),
        // A product that does not exist, and a departure that is taken.
        put(`/v1/rides/${id("early")}`, ride(id, { service_date: "2026-12-17", planned_departure: "06:00" })),
        put(`/v1/rides/${id("early-too")}`, ride(id, { service_date: "2026-12-17", planned_departure: "06:00", wallet_item_id: id("product") })),
      ],
    },
    {
      name: "a ride that stays on its day needs no room there, also when the limit came down since",
      given: (id) => [
        ...network(id),
        put(`/v1/rides/${id("first")}`, ride(id, { planned_departure: "07:00" })),
        put(`/v1/rides/${id("second")}`, ride(id, { planned_departure: "08:00" })),
      ],
      settings: { rides_per_day: 1 },
      steps: (id, seen) => [
        put(`/v1/rides/${id("second")}`, () => ride(id, { planned_departure: "08:05", base_version: seen("second") })),
        put(`/v1/rides/${id("third")}`, ride(id, { service_date: "2026-12-15" })),
        put(`/v1/rides/${id("third")}`, () => ride(id, { base_version: seen("third") })),
      ],
    },
    {
      // Nought rides a day is no setting: the default holds.
      name: "a setting that breaks its rules gives way to the default",
      settings: { rides_per_day: 0 },
      steps: (id) => [...network(id), put(`/v1/rides/${id("first")}`, ride(id)), put(`/v1/rides/${id("second")}`, ride(id, { planned_departure: "09:00" }))],
    },
    {
      name: "a ride keeps a route that was wiped, and no new ride takes it",
      given: (id, seen) => [
        ...network(id),
        put(`/v1/routes/${id("route")}`, { line_id: id("line"), stop_ids: [id("brug"), id("park")], base_version: 0 }),
        put(`/v1/rides/${id("ride")}`, ride(id, { route_id: id("route") })),
        wipe(`/v1/routes/${id("route")}`, () => seen("route")),
      ],
      steps: (id, seen) => [
        put(`/v1/rides/${id("ride")}`, () => ride(id, { route_id: id("route"), vehicle_number: "4021", base_version: seen("ride") })),
        put(`/v1/rides/${id("new")}`, ride(id, { route_id: id("route"), service_date: "2026-12-15" })),
      ],
    },
    {
      name: "lines and stops, made, sent again and changed",
      steps: (id, seen) => [
        put(`/v1/lines/${id("bus")}`, line("70a")),
        put(`/v1/lines/${id("bus")}`, line("70a")),
        put(`/v1/lines/${id("tram")}`, line("70a", "tram")),
        put(`/v1/lines/${id("bus")}`, () => line("70b", "bus", seen("bus"))),
        put(`/v1/lines/${id("bus")}`, () => line("70b", "bus", seen("bus") - 1)),
        put(`/v1/lines/${id("bus")}`, () => line("70c", "bus", seen("bus") - 1)),
        put(`/v1/lines/${id("bus")}`, line("70a", "bus", 0)),
        put(`/v1/lines/${id("never")}`, line("1", "bus", 3)),
        put(`/v1/lines/${id("blank")}`, line("  ")),
        put(`/v1/stops/${id("markt")}`, stop("Markt", "Teststad")),
        put(`/v1/stops/${id("markt")}`, stop("Markt", "Teststad")),
        put(`/v1/stops/${id("markt-elders")}`, stop("Markt", "Voorbeeldgem")),
        put(`/v1/stops/${id("markt-again")}`, stop("MARKT", "teststad")),
        put(`/v1/stops/${id("markt-plain")}`, stop("Markt")),
        put(`/v1/stops/${id("markt-elders")}`, () => stop("markt", "Teststad", seen("markt-elders"))),
        put(`/v1/stops/${id("markt-elders")}`, () => stop("Markt (Voorbeeldgem)", null, seen("markt-elders"))),
        put(`/v1/stops/${id("dots")}`, stop("...")),
        put(`/v1/stops/${id("never")}`, stop("Teststad Kerk", null, 2)),
      ],
    },
    {
      name: "the colour of a line, made, sent again and changed",
      steps: (id, seen) => [
        put(`/v1/lines/${id("line")}`, line()),
        put(`/v1/line-colors/${id("line")}`, { color: "#E40521", base_version: 0 }),
        put(`/v1/line-colors/${id("line")}`, { color: "#E40521", base_version: 0 }),
        put(`/v1/line-colors/${id("line")}`, () => ({ color: "#0056A4", base_version: seen.colour("line") })),
        put(`/v1/line-colors/${id("line")}`, () => ({ color: "#0056A4", base_version: seen.colour("line") - 1 })),
        put(`/v1/line-colors/${id("line")}`, () => ({ color: "#15882E", base_version: seen.colour("line") - 1 })),
        put(`/v1/line-colors/${id("line")}`, () => ({ color: "red", base_version: seen.colour("line") })),
        put(`/v1/line-colors/${id("line")}`, { color: "#15882E", base_version: 5 }),
      ],
    },
    {
      name: "addresses that are not routes, or not quite",
      steps: (id) => [
        ...network(id),
        { method: "GET", url: "/v1/nothing" },
        put(`/v1/rides/${id("ride")}/extra`, ride(id)),
        put("/v1/rides/", ride(id)),
        put("/v1/rides/not-an-id", ride(id)),
        put(`/v1/rides/${id("ride").toUpperCase()}`, ride(id)),
        { method: "GET", url: "/v1/me?unknown=1" },
      ],
    },
  ]);
});

// What the route maker of step 3.7 writes: routes and segments, with each
// rule and each code of the server, and the rule that a ride takes a route
// only with both its stops on it.
describe("routes and segments", () => {
  compare([
    {
      name: "a route made, sent again, changed, wiped and brought back",
      steps: (id, seen) => [
        ...network(id),
        put(`/v1/stops/${id("kerk")}`, stop("Teststad Kerk")),
        put(`/v1/routes/${id("route")}`, routeBody(id, ["brug", "park"])),
        put(`/v1/routes/${id("route")}`, routeBody(id, ["brug", "park"])),
        // A stop in between, and then that stop moved up.
        put(`/v1/routes/${id("route")}`, () => routeBody(id, ["brug", "kerk", "park"], { base_version: seen("route") })),
        put(`/v1/routes/${id("route")}`, () => routeBody(id, ["kerk", "brug", "park"], { base_version: seen("route") })),
        // An old version: the same as now is the same answer, another is a conflict.
        put(`/v1/routes/${id("route")}`, () => routeBody(id, ["kerk", "brug", "park"], { base_version: seen("route") - 1 })),
        put(`/v1/routes/${id("route")}`, () => routeBody(id, ["brug", "park"], { base_version: seen("route") - 1 })),
        // The same stops in another order are another route.
        put(`/v1/routes/${id("route")}`, () => routeBody(id, ["brug", "kerk", "park"], { base_version: seen("route") - 1 })),
        wipe(`/v1/routes/${id("route")}`, () => seen("route") - 1),
        wipe(`/v1/routes/${id("route")}`, () => seen("route")),
        wipe(`/v1/routes/${id("route")}`, () => seen("route")),
        wipe(`/v1/routes/${id("route")}`, 1),
        // Undo: a write on the tombstone, on an old version and then on its own.
        put(`/v1/routes/${id("route")}`, () => routeBody(id, ["kerk", "brug", "park"], { base_version: seen("route") - 1 })),
        put(`/v1/routes/${id("route")}`, () => routeBody(id, ["kerk", "brug", "park"], { base_version: seen("route") })),
        put(`/v1/routes/${id("never")}`, routeBody(id, ["brug", "park"], { base_version: 4 })),
        wipe(`/v1/routes/${id("never")}`, 1),
      ],
    },
    {
      name: "the rules of a route, in the order of the server",
      settings: { stops_per_route: 2 },
      given: (id, seen) => [
        ...network(id),
        put(`/v1/stops/${id("kerk")}`, stop("Teststad Kerk")),
        put(`/v1/lines/${id("wiped-line")}`, line("9")),
        wipe(`/v1/lines/${id("wiped-line")}`, () => seen("wiped-line")),
        put(`/v1/stops/${id("wiped-stop")}`, stop("Teststad Markt")),
        wipe(`/v1/stops/${id("wiped-stop")}`, () => seen("wiped-stop")),
      ],
      steps: (id, seen) => [
        put(`/v1/routes/${id("long")}`, routeBody(id, ["brug", "kerk", "park"])),
        // The schema comes first: a stop twice before a route that is too long.
        put(`/v1/routes/${id("twice")}`, routeBody(id, ["brug", "park", "brug"])),
        put(`/v1/routes/${id("empty")}`, routeBody(id, [])),
        put(`/v1/routes/${id("gone-line")}`, routeBody(id, ["brug", "park"], { line_id: id("wiped-line") })),
        put(`/v1/routes/${id("unknown-line")}`, routeBody(id, ["brug", "park"], { line_id: id("nothing") })),
        put(`/v1/routes/${id("gone-stop")}`, routeBody(id, ["brug", "wiped-stop"])),
        put(`/v1/routes/${id("unknown-stop")}`, routeBody(id, ["brug", "nothing"])),
        // Too long is said before a line that is gone.
        put(`/v1/routes/${id("long-gone")}`, routeBody(id, ["brug", "kerk", "park"], { line_id: id("wiped-line") })),
        put(`/v1/routes/${id("one")}`, routeBody(id, ["brug"])),
        // A change is checked as a new route is, but only on the version it saw.
        put(`/v1/routes/${id("one")}`, () => routeBody(id, ["brug", "kerk", "park"], { base_version: seen("one") })),
        put(`/v1/routes/${id("one")}`, () => routeBody(id, ["brug", "wiped-stop"], { base_version: seen("one") })),
        put(`/v1/routes/${id("one")}`, routeBody(id, ["brug", "kerk", "park"], { base_version: 999 })),
        put(`/v1/routes/${id("never")}`, routeBody(id, ["brug", "kerk", "park"], { base_version: 3 })),
        put(`/v1/routes/${id("two")}`, routeBody(id, ["park", "kerk"])),
      ],
    },
    {
      // Nought stops a route is no setting: the default holds.
      name: "a length of route that breaks its rules gives way to the default",
      settings: { stops_per_route: 0 },
      steps: (id) => [
        ...network(id),
        put(`/v1/stops/${id("kerk")}`, stop("Teststad Kerk")),
        put(`/v1/routes/${id("route")}`, routeBody(id, ["brug", "kerk", "park"])),
      ],
    },
    {
      name: "a route stays on its line once a ride took it, also a ride that was wiped",
      given: (id, seen) => [
        ...network(id),
        put(`/v1/lines/${id("other")}`, line("71")),
        put(`/v1/routes/${id("route")}`, routeBody(id, ["brug", "park"])),
        put(`/v1/routes/${id("free")}`, routeBody(id, ["brug", "park"])),
        put(`/v1/rides/${id("ride")}`, ride(id, { route_id: id("route") })),
        wipe(`/v1/rides/${id("ride")}`, () => seen("ride")),
      ],
      steps: (id, seen) => [
        put(`/v1/routes/${id("route")}`, () => routeBody(id, ["brug", "park"], { line_id: id("other"), base_version: seen("route") })),
        // On its own line it may change.
        put(`/v1/routes/${id("route")}`, () => routeBody(id, ["park", "brug"], { base_version: seen("route") })),
        put(`/v1/routes/${id("free")}`, () => routeBody(id, ["brug", "park"], { line_id: id("other"), base_version: seen("free") })),
        // Wiped, it can still not come back on another line.
        wipe(`/v1/routes/${id("route")}`, () => seen("route")),
        put(`/v1/routes/${id("route")}`, () => routeBody(id, ["brug", "park"], { line_id: id("other"), base_version: seen("route") })),
        put(`/v1/routes/${id("route")}`, () => routeBody(id, ["brug", "park"], { base_version: seen("route") })),
      ],
    },
    {
      name: "the limits on routes and segments of one's own",
      settings: { own_routes: 1, own_segments: 1 },
      given: (id) => [...network(id), put(`/v1/stops/${id("kerk")}`, stop("Teststad Kerk"))],
      steps: (id, seen) => [
        put(`/v1/routes/${id("first")}`, routeBody(id, ["brug", "park"])),
        put(`/v1/routes/${id("second")}`, routeBody(id, ["park", "brug"])),
        // The same write sent again still gets its answer, and a change is no new route.
        put(`/v1/routes/${id("first")}`, routeBody(id, ["brug", "park"])),
        put(`/v1/routes/${id("first")}`, () => routeBody(id, ["brug", "kerk", "park"], { base_version: seen("first") })),
        // A line that does not exist is said before a full account.
        put(`/v1/routes/${id("gone")}`, routeBody(id, ["brug", "park"], { line_id: id("nothing") })),
        wipe(`/v1/routes/${id("first")}`, () => seen("first")),
        put(`/v1/routes/${id("second")}`, routeBody(id, ["park", "brug"])),
        // A wiped route that comes back needs room too.
        put(`/v1/routes/${id("first")}`, () => routeBody(id, ["brug", "park"], { base_version: seen("first") })),
        put(segmentUrl(id, "brug", "park"), segment(600, 120)),
        put(segmentUrl(id, "park", "kerk"), segment(400, 60)),
        put(segmentUrl(id, "park", "brug"), segment(600, 120)),
        put(segmentUrl(id, "brug", "park"), () => segment(650, 120, seen.segment("brug", "park"))),
        // A stop that does not exist is said before a full account.
        put(segmentUrl(id, "park", "nothing"), segment(400, 60)),
        wipe(segmentUrl(id, "brug", "park"), () => seen.segment("brug", "park")),
        put(segmentUrl(id, "park", "kerk"), segment(400, 60)),
        put(segmentUrl(id, "brug", "park"), () => segment(600, 120, seen.segment("brug", "park"))),
      ],
    },
    {
      // What the list of routes wipes since step 3.9: a line or a stop that
      // no live route and no live ride uses. A stop takes its live segments
      // along, and its undo writes them back on their tombstones.
      name: "a line and a stop wiped once nothing uses them, refused while something does, and brought back",
      given: (id, seen) => [
        ...network(id),
        put(`/v1/stops/${id("kerk")}`, stop("Teststad Kerk")),
        put(`/v1/stops/${id("markt")}`, stop("Teststad Markt")),
        // The route uses the line, kerk and markt; the ride the line, brug
        // (where it starts) and park (where it ends).
        put(`/v1/routes/${id("route")}`, routeBody(id, ["kerk", "markt"])),
        put(`/v1/rides/${id("ride")}`, ride(id)),
        put(segmentUrl(id, "brug", "kerk"), segment(500, 60)),
        put(segmentUrl(id, "markt", "park"), segment(700, 90)),
        wipe(segmentUrl(id, "markt", "park"), () => seen.segment("markt", "park")),
      ],
      steps: (id, seen) => [
        wipe(`/v1/lines/${id("line")}`, () => seen("line")),
        wipe(`/v1/stops/${id("kerk")}`, () => seen("kerk")),
        wipe(`/v1/stops/${id("brug")}`, () => seen("brug")),
        wipe(`/v1/stops/${id("park")}`, () => seen("park")),
        // A wiped route uses nothing; the ride still holds the line.
        wipe(`/v1/routes/${id("route")}`, () => seen("route")),
        wipe(`/v1/lines/${id("line")}`, () => seen("line")),
        // Kerk takes its one live segment along, first. Undo: the stop on its
        // tombstone, then its segment on the tombstone the wipe gave it, the
        // version just before the stop's (the stop came back one after it).
        wipe(`/v1/stops/${id("kerk")}`, () => seen("kerk")),
        // Sent again: the same answer, the same segment named.
        wipe(`/v1/stops/${id("kerk")}`, () => seen("kerk")),
        put(`/v1/stops/${id("kerk")}`, () => stop("Teststad Kerk", null, seen("kerk"))),
        put(segmentUrl(id, "kerk", "brug"), () => segment(500, 60, seen("kerk") - 2)),
        // Markt's segment was wiped already: nothing goes along.
        wipe(`/v1/stops/${id("markt")}`, () => seen("markt")),
        // Once the ride is gone too, nothing holds the line, brug or park.
        wipe(`/v1/rides/${id("ride")}`, () => seen("ride")),
        wipe(`/v1/lines/${id("line")}`, () => seen("line") - 1),
        wipe(`/v1/lines/${id("line")}`, () => seen("line")),
        wipe(`/v1/lines/${id("line")}`, () => seen("line")),
        wipe(`/v1/stops/${id("park")}`, () => seen("park")),
        // Brug takes the segment that came back.
        wipe(`/v1/stops/${id("brug")}`, () => seen("brug")),
        // A segment whose other stop is gone cannot come back.
        put(segmentUrl(id, "brug", "kerk"), () => segment(500, 60, seen("brug") - 1)),
        wipe(`/v1/stops/${id("nothing")}`, 1),
        wipe(`/v1/lines/${id("nothing")}`, 1),
        put(`/v1/lines/${id("line")}`, () => line("70a", "bus", seen("line"))),
        // A stop of that name made meanwhile keeps a wiped one from coming back.
        put(`/v1/stops/${id("other")}`, stop("teststad markt")),
        put(`/v1/stops/${id("markt")}`, () => stop("Teststad Markt", null, seen("markt"))),
      ],
    },
    {
      name: "a line or a stop wiped comes back only where there is room",
      settings: { own_lines: 1, own_stops: 1 },
      given: (id, seen) => [
        put(`/v1/lines/${id("line")}`, line()),
        put(`/v1/stops/${id("brug")}`, stop("Teststad Brug")),
        wipe(`/v1/lines/${id("line")}`, () => seen("line")),
        wipe(`/v1/stops/${id("brug")}`, () => seen("brug")),
      ],
      steps: (id, seen) => [
        put(`/v1/lines/${id("other")}`, line("71")),
        put(`/v1/stops/${id("park")}`, stop("Teststad Park")),
        put(`/v1/lines/${id("line")}`, () => line("70a", "bus", seen("line"))),
        put(`/v1/stops/${id("brug")}`, () => stop("Teststad Brug", null, seen("brug"))),
      ],
    },
    {
      name: "a segment made, sent again, changed, wiped and brought back",
      steps: (id, seen) => [
        ...network(id),
        put(`/v1/stops/${id("kerk")}`, stop("Teststad Kerk")),
        // 0 is less than a minute, as a timetable gives it.
        put(segmentUrl(id, "brug", "park"), segment(600, 0)),
        // The same pair, named the other way round.
        put(segmentUrl(id, "park", "brug"), segment(600, 0)),
        put(segmentUrl(id, "brug", "park"), () => segment(null, 0, seen.segment("brug", "park"))),
        // An old version: the same as now is the same answer, another is a conflict.
        put(segmentUrl(id, "park", "brug"), () => segment(null, 0, seen.segment("brug", "park") - 1)),
        put(segmentUrl(id, "park", "brug"), () => segment(700, 0, seen.segment("brug", "park") - 1)),
        wipe(segmentUrl(id, "brug", "park"), () => seen.segment("brug", "park") - 1),
        wipe(segmentUrl(id, "park", "brug"), () => seen.segment("brug", "park")),
        wipe(segmentUrl(id, "park", "brug"), () => seen.segment("brug", "park")),
        // The pair keeps its one row: a new write meets the tombstone, and
        // comes back on its version.
        put(segmentUrl(id, "brug", "park"), segment(700, 60)),
        put(segmentUrl(id, "brug", "park"), () => segment(700, 60, seen.segment("brug", "park"))),
        put(segmentUrl(id, "park", "kerk"), segment(400, 60, 3)),
        wipe(segmentUrl(id, "park", "kerk"), 1),
      ],
    },
    {
      name: "the rules of a segment",
      given: (id, seen) => [
        ...network(id),
        put(`/v1/stops/${id("kerk")}`, stop("Teststad Kerk")),
        put(`/v1/stops/${id("wiped-stop")}`, stop("Teststad Markt")),
        wipe(`/v1/stops/${id("wiped-stop")}`, () => seen("wiped-stop")),
      ],
      steps: (id) => [
        // A segment that knows nothing is no segment.
        put(segmentUrl(id, "brug", "park"), segment(null, null)),
        put(segmentUrl(id, "brug", "park"), segment(0, 60)),
        put(segmentUrl(id, "brug", "park"), segment(200_001, 60)),
        put(segmentUrl(id, "brug", "park"), segment(600, 14_401)),
        put(segmentUrl(id, "brug", "park"), segment(600.5, 60)),
        put(segmentUrl(id, "brug", "park"), segment(600, -1)),
        put(segmentUrl(id, "brug", "brug"), segment(600, 60)),
        put(`/v1/segments/${id("brug")}`, segment(600, 60)),
        put(`${segmentUrl(id, "brug", "park")}/extra`, segment(600, 60)),
        put(segmentUrl(id, "brug", "wiped-stop"), segment(600, 60)),
        put(segmentUrl(id, "nothing", "brug"), segment(600, 60)),
        // The most a segment may be, and the least.
        put(segmentUrl(id, "brug", "kerk"), segment(200_000, 14_400)),
        put(segmentUrl(id, "kerk", "park"), segment(1, null)),
        wipe(segmentUrl(id, "brug", "nothing"), 1),
        { method: "DELETE", url: segmentUrl(id, "brug", "kerk") },
      ],
    },
    {
      name: "a ride takes a route only with both its stops on it, and keeps one it had",
      settings: { rides_per_day: 2 },
      given: (id) => [...network(id), put(`/v1/stops/${id("kerk")}`, stop("Teststad Kerk")), put(`/v1/routes/${id("route")}`, routeBody(id, ["brug", "kerk"]))],
      steps: (id, seen) => [
        put(`/v1/rides/${id("off")}`, ride(id, { route_id: id("route") })),
        put(`/v1/rides/${id("on")}`, ride(id, { route_id: id("route"), to_stop_id: id("kerk") })),
        // The other way along the route.
        put(`/v1/rides/${id("back")}`, ride(id, { route_id: id("route"), from_stop_id: id("kerk"), to_stop_id: id("brug"), planned_departure: "17:00" })),
        // On a day that is full, the route is said first.
        put(`/v1/rides/${id("full-off")}`, ride(id, { route_id: id("route"), planned_departure: "18:00" })),
        put(`/v1/rides/${id("full-on")}`, ride(id, { route_id: id("route"), to_stop_id: id("kerk"), planned_departure: "18:00" })),
        // A ride that had the route keeps it, whatever else changes.
        put(`/v1/rides/${id("on")}`, () => ride(id, { route_id: id("route"), base_version: seen("on") })),
        // The route loses a stop: the ride that had it keeps it, and no new ride takes it.
        put(`/v1/routes/${id("route")}`, () => routeBody(id, ["brug", "park"], { base_version: seen("route") })),
        put(`/v1/rides/${id("back")}`, () =>
          ride(id, {
            route_id: id("route"),
            from_stop_id: id("kerk"),
            to_stop_id: id("brug"),
            planned_departure: "17:00",
            vehicle_number: "4021",
            base_version: seen("back"),
          }),
        ),
        put(`/v1/rides/${id("new")}`, ride(id, { route_id: id("route"), to_stop_id: id("kerk"), service_date: "2026-12-15" })),
        put(`/v1/rides/${id("new")}`, ride(id, { route_id: id("route"), service_date: "2026-12-15" })),
      ],
    },
    {
      name: "routes and segments without a session, with input that is right and with input that is wrong",
      steps: (id) => [
        put(`/v1/routes/${id("route")}`, routeBody(id, ["brug", "park"]), { signedOut: true }),
        put(`/v1/routes/${id("route")}`, routeBody(id, ["brug", "brug"]), { signedOut: true }),
        wipe(`/v1/routes/${id("route")}`, 1, { signedOut: true }),
        put(segmentUrl(id, "brug", "park"), segment(600, 60), { signedOut: true }),
        put(segmentUrl(id, "brug", "park"), segment(null, null), { signedOut: true }),
        wipe(segmentUrl(id, "brug", "park"), 1, { signedOut: true }),
      ],
    },
  ]);
});

// An export file, as GET /v1/export gives one. Its ids only tie its rows
// together: an import makes rows with ids of its own.
const fileOf = (parts: Record<string, unknown[]>) => ({
  format: "turfer",
  version: 1,
  lines: [],
  stops: [],
  routes: [],
  segments: [],
  wallet: [],
  rides: [],
  ...parts,
});
const fileLine = (id: string, number = "70a", mode = "bus", color: string | null = null) => ({ id, public_number: number, mode, color });
const fileStop = (id: string, name: string, municipality: string | null = null) => ({ id, name, municipality });
function fileRide(id: Ids, name: string, overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = { ...ride(id, overrides) };
  delete values["base_version"];
  return { id: id(name), ...values, distance_source: values["distance_m"] === null ? null : "manual", note_unreadable: false };
}
// An import, on the cursor of the account that the side saw last (on) where
// it names one: an import that replaces a ride always does.
const importing = (file: Lazy<unknown>, keep_file: Lazy<unknown[]> = [], { on, ...extra }: Partial<Step> & { on?: Lazy<unknown> } = {}): Step => ({
  method: "POST",
  url: "/v1/import",
  body: () => ({ file: now(file), keep_file: now(keep_file), ...(on === undefined ? {} : { base_cursor: now(on) }) }),
  ...extra,
});
const previewing = (file: Lazy<unknown>, keep_file: Lazy<unknown[]> = []): Step => ({ ...importing(file, keep_file), url: "/v1/import/preview" });

// The account's own network and rides, as an export file names them: the
// line and stops of network(), and a file line, stops and rides of its own.
const theirs = (id: Ids, rides: Record<string, unknown>[]) =>
  fileOf({
    lines: [fileLine(id("f-line"), "70a", "bus", "#E40521"), fileLine(id("f-tram"), "4", "tram")],
    stops: [fileStop(id("f-brug"), "Teststad Brug"), fileStop(id("f-park"), "Teststad Park"), fileStop(id("f-kerk"), "Kerk", "Voorbeeldgem")],
    routes: [{ id: id("f-route"), line_id: id("f-line"), stop_ids: [id("f-brug"), id("f-park"), id("f-kerk")] }],
    segments: [{ stop_a_id: id("f-brug"), stop_b_id: id("f-park"), distance_m: 900, duration_s: 120 }].map((segment) => {
      const [a, b] = stopPair(segment.stop_a_id, segment.stop_b_id);
      return { ...segment, stop_a_id: a, stop_b_id: b };
    }),
    rides,
  });
const fileRideOn = (id: Ids, name: string, overrides: Record<string, unknown> = {}) =>
  fileRide(id, name, { line_id: id("f-line"), from_stop_id: id("f-brug"), to_stop_id: id("f-park"), ...overrides });

describe("the export and the import", () => {
  compare([
    {
      name: "an export, and the same file imported into the same account",
      given: (id) => [
        ...network(id),
        put(`/v1/line-colors/${id("line")}`, { color: "#E40521", base_version: 0 }),
        put(`/v1/routes/${id("route")}`, routeBody(id, ["brug", "park"])),
        put(segmentUrl(id, "brug", "park"), segment(600, 60)),
        put(`/v1/rides/${id("ride")}`, ride(id, { route_id: id("route"), planned_departure: "07:42", note: "Vol" })),
        put(`/v1/rides/${id("loose")}`, ride(id)),
      ],
      steps: (id) => {
        const file = fileOf({
          lines: [fileLine(id("line"), "70a", "bus", "#E40521")],
          stops: [fileStop(id("brug"), "Teststad Brug"), fileStop(id("park"), "Teststad Park")],
          routes: [{ id: id("route"), line_id: id("line"), stop_ids: [id("brug"), id("park")] }],
          segments: [{ ...Object.fromEntries(stopPair(id("brug"), id("park")).map((stopId, n) => [n === 0 ? "stop_a_id" : "stop_b_id", stopId])), distance_m: 600, duration_s: 60 }],
          rides: [fileRide(id, "ride", { route_id: id("route"), planned_departure: "07:42", note: "Vol" }), fileRide(id, "loose")],
        });
        return [{ method: "GET", url: "/v1/export" }, previewing(file), importing(file)];
      },
    },
    {
      name: "an import into an empty account, and the same file again",
      steps: (id) => {
        const file = theirs(id, [
          fileRideOn(id, "f-ride", { route_id: id("f-route"), planned_departure: "07:42", note: "Vol", vehicle_number: "4321" }),
          fileRideOn(id, "f-loose", { line_id: id("f-tram"), from_stop_id: id("f-kerk"), detour: true }),
          fileRideOn(id, "f-early", { service_date: "2026-11-30", planned_departure: "08:00" }),
          fileRideOn(id, "f-later", { service_date: "2026-12-21", planned_departure: "08:00" }),
        ]);
        return [previewing(file), { method: "GET", url: "/v1/changes?since=0" }, importing(file), { method: "GET", url: "/v1/changes?since=0" }, importing(file)];
      },
    },
    {
      name: "a ride at a departure the account has: kept without a choice, refused on an old version, replaced on the version seen",
      given: (id) => [...network(id), put(`/v1/rides/${id("ride")}`, ride(id, { planned_departure: "07:42", note: "Mijn rit" }))],
      steps: (id, seen) => {
        const file = theirs(id, [fileRideOn(id, "f-ride", { planned_departure: "07:42", note: "Uit het bestand" })]);
        const on = () => seen.cursor();
        return [
          previewing(file),
          importing(file),
          // On the account as it is now, so that the choice is what refuses.
          everything,
          importing(file, () => [{ ride_id: id("ride"), version: seen("ride") - 1 }], { on }),
          importing(file, () => [{ ride_id: id("unknown"), version: 1 }], { on }),
          previewing(file, () => [{ ride_id: id("ride"), version: seen("ride") }]),
          importing(file, () => [{ ride_id: id("ride"), version: seen("ride") }], { on }),
          // The same again: the account changed with the import before it.
          importing(file, () => [{ ride_id: id("ride"), version: seen("ride") }], { on }),
        ];
      },
    },
    {
      name: "an import on the cursor of its preview: refused once the account changed since, with a choice and without, and a choice without a cursor",
      given: (id) => [...network(id), put(`/v1/rides/${id("ride")}`, ride(id, { planned_departure: "07:42", note: "Mijn rit" }))],
      steps: (id, seen) => {
        const file = theirs(id, [fileRideOn(id, "f-ride", { planned_departure: "07:42", note: "Uit het bestand" })]);
        const choice = () => [{ ride_id: id("ride"), version: seen("ride") }];
        const on = () => seen.cursor();
        return [
          previewing(file),
          // Another device writes: the account is no longer the one the
          // preview looked at.
          put(`/v1/line-colors/${id("line")}`, { color: "#E40521", base_version: 0 }),
          importing(file, [], { on }),
          importing(file, choice, { on }),
          // A choice names the account it saw, always; a cursor is a whole
          // number from 0.
          importing(file, choice),
          importing(file, [], { on: -1 }),
          importing(file, [], { on: 1.5 }),
          importing(file, [], { on: "7" }),
          // An import that only adds runs without one, on the account of now.
          previewing(file),
          importing(file, choice, { on }),
          importing(file),
          everything,
        ];
      },
    },
    {
      name: "a ride of a file that could not open its note: the account's note stays, and the note alone is no question",
      given: (id) => [...network(id), put(`/v1/rides/${id("ride")}`, ride(id, { planned_departure: "07:42", note: "Mijn rit" }))],
      steps: (id, seen) => {
        const silent = (changes: Record<string, unknown> = {}) =>
          theirs(id, [{ ...fileRideOn(id, "f-ride", { planned_departure: "07:42", ...changes }), note: null, note_unreadable: true }]);
        return [
          previewing(silent()),
          importing(silent()),
          previewing(silent({ vehicle_number: "5555" })),
          importing(silent({ vehicle_number: "5555" }), () => [{ ride_id: id("ride"), version: seen("ride") }], { on: () => seen.cursor() }),
          { method: "GET", url: "/v1/changes?since=0" },
        ];
      },
    },
    {
      // The one replacement of this scenario is on the version the given
      // ride has: an import answer names no version to write on after it.
      name: "a ride of a file that could not open its note, where the account cannot open its own either: the sealed note stays",
      given: (id) => [...network(id), put(`/v1/rides/${id("ride")}`, ride(id, { planned_departure: "07:42", note: "Mijn rit" }))],
      steps: (id, seen) => {
        const silent = theirs(id, [{ ...fileRideOn(id, "f-ride", { planned_departure: "07:42", vehicle_number: "6666" }), note: null, note_unreadable: true }]);
        return [
          { ...previewing(silent), otherNoteKeys: true },
          importing(silent, () => [{ ride_id: id("ride"), version: seen("ride") }], { otherNoteKeys: true, on: () => seen.cursor() }),
          { method: "GET", url: "/v1/changes?since=0" },
        ];
      },
    },
    {
      name: "a file that is no export of Turfer, a damaged one, one of a newer Turfer, and a choice that is no choice",
      given: (id) => network(id),
      steps: (id) => {
        const file = theirs(id, [fileRideOn(id, "f-ride")]);
        return [
          importing({ app: "another-app", v: 2, rides: [] }),
          importing(undefined),
          importing("not a file"),
          importing({ ...file, rides: [fileRideOn(id, "f-ride", { line_id: id("missing") })] }),
          importing({ ...file, version: 2 }),
          previewing({ ...file, version: 0 }),
          importing(file, [{ ride_id: "not-an-id", version: 1 }]),
          importing(file, [{ ride_id: id("ride"), version: 0 }]),
          { method: "POST", url: "/v1/import", body: { keep_file: [] } },
          { method: "POST", url: "/v1/import", body: { file } },
        ];
      },
    },
    {
      name: "the rules of the account in an import: a full day, two lines of one number, and its limits",
      settings: { rides_per_day: 2, own_routes: 1 },
      given: (id) => [
        ...network(id),
        put(`/v1/lines/${id("twin")}`, line()),
        put(`/v1/routes/${id("route")}`, routeBody(id, ["brug", "park"])),
        put(`/v1/rides/${id("ride")}`, ride(id, { service_date: "2026-12-15", planned_departure: "06:00" })),
      ],
      steps: (id) => {
        const busy = theirs(id, [
          fileRide(id, "f-1", { line_id: id("f-tram"), from_stop_id: id("f-kerk"), to_stop_id: id("f-park"), service_date: "2026-12-15", planned_departure: "09:00" }),
          fileRide(id, "f-2", { line_id: id("f-tram"), from_stop_id: id("f-kerk"), to_stop_id: id("f-park"), service_date: "2026-12-15", planned_departure: "08:00" }),
          fileRideOn(id, "f-3", { planned_departure: "10:00" }),
        ]);
        const routes = { ...busy, routes: [...busy.routes, { id: id("f-route-2"), line_id: id("f-tram"), stop_ids: [id("f-kerk"), id("f-park")] }] };
        return [previewing(busy), previewing(routes), importing(routes), importing(busy), { method: "GET", url: "/v1/changes?since=0" }];
      },
    },
    {
      name: "the export and the import without a session, with input that is right and with input that is wrong",
      steps: (id) => [
        { method: "GET", url: "/v1/export", signedOut: true },
        importing(theirs(id, []), [], { signedOut: true }),
        importing({ app: "another-app" }, [], { signedOut: true }),
        importing(theirs(id, []), [{ ride_id: "not-an-id", version: 1 }], { signedOut: true }),
        { ...previewing(theirs(id, [])), signedOut: true },
      ],
    },
  ]);
});

// Input the database cannot keep is refused by the shared schemas, so on
// both sides alike: tests/database/unkeepable-input.test.ts shows what each
// did on the server before.
describe("input the database cannot keep", () => {
  compare([
    {
      name: "a version beyond the integer, a NUL in a text, and the largest version there is",
      given: (id) => [...network(id), put(`/v1/rides/${id("ride")}`, ride(id, { planned_departure: "07:42" }))],
      steps: (id) => [
        { method: "GET", url: "/v1/changes?since=2147483648" },
        { method: "GET", url: "/v1/changes?since=2147483647" },
        { method: "DELETE", url: `/v1/rides/${id("ride")}?base_version=2147483648` },
        put(`/v1/rides/${id("ride")}`, ride(id, { planned_departure: "07:42", base_version: 2147483648 })),
        put(`/v1/rides/${id("ride")}`, ride(id, { planned_departure: "07:42", note: "Later", base_version: 2147483647 })),
        put(`/v1/lines/${id("nul-line")}`, line("7\u0000")),
        put(`/v1/stops/${id("nul-stop")}`, stop("Teststad\u0000Plein")),
        put(`/v1/stops/${id("nul-town")}`, stop("Plein", "Test\u0000stad")),
        put(`/v1/rides/${id("nul-vehicle")}`, ride(id, { planned_departure: "08:00", vehicle_number: "55\u000012" })),
        put(`/v1/rides/${id("nul-note")}`, ride(id, { planned_departure: "08:10", note: "Druk\u0000" })),
        { method: "POST", url: "/v1/import", body: { file: {}, keep_file: [], base_cursor: 2147483648 } },
      ],
    },
  ]);
});

// The rewards and the tariffs are the same for everyone, and only the admin
// writes them: the played API starts with the rows the server has, in
// another order, and must give them as the server does.
describe("the shared data", () => {
  it("gives the rewards and the tariffs in the order of the server, to a signed-in Turfer only", async () => {
    // Two rewards in one place: the code decides.
    try {
      await world.env.owner.query(`insert into app.reward (code, rule, name, sort_order) values
        ('probe_b', '{"type":"weekend_ride"}', '{"nl":"Proef B"}', 50), ('probe_a', '{"type":"weekend_ride"}', '{"nl":"Proef A"}', 50)`);
      // Age groups in one place, products, and prices of one product for two
      // groups and from two days on: each list has an order of its own.
      await world.env.owner.query(`insert into app.age_group (code, min_age, max_age, sort_order) values
        ('probe_old', 65, null, 90), ('probe_young', 6, 24, 90), ('probe_first', 25, 64, 80)`);
      await world.env.owner.query(`insert into app.product (code, kind, rides, period_months) values
        ('probe_single', 'single', null, null), ('probe_card', 'ride_card', 10, null)`);
      await world.env.owner.query(`insert into app.tariff (product_id, age_group_id, price_cents, valid_from, valid_until, source, checked_on)
        select p.id, g.id, price, day::date, until::date, 'invented', '2026-12-01'
        from (values ('probe_single', 'probe_young', 250, '2027-02-01', null), ('probe_single', 'probe_young', 240, '2026-12-01', '2027-02-01'),
                     ('probe_single', 'probe_old', 200, '2026-12-01', null), ('probe_card', 'probe_young', 1700, '2026-12-01', null)) as row (product, age_group, price, day, until)
        join app.product p on p.code = row.product join app.age_group g on g.code = row.age_group`);
      const t = await world.turfer();
      const ask = async (url: string, signedOut = false) => {
        const response = await t.app.inject({ method: "GET", url, headers: signedOut ? { origin } : t.headers() });
        return { status: response.statusCode, body: response.json<unknown>() };
      };
      const server = [await ask("/v1/rewards"), await ask("/v1/tariffs"), await ask("/v1/rewards", true), await ask("/v1/tariffs", true)];
      const rewards = server[0]!.body as PlayedState["rewards"];
      expect(rewards.length).toBeGreaterThan(2);
      // As rows of the database, with what the answer leaves out.
      const stored = rewards.map((reward) => ({ ...reward, turfs: null, active: true }));
      const tariffs = server[1]!.body as PlayedState["tariffs"];
      expect([tariffs.age_groups.length, tariffs.products.length, tariffs.tariffs.length].every((rows) => rows >= 2)).toBe(true);
      // As the admin wrote them: in another order than the server gives.
      const unordered = { age_groups: tariffs.age_groups.toReversed(), products: tariffs.products.toReversed(), tariffs: tariffs.tariffs.toReversed() };
      const api = playedApi({ today, rewards: stored.reverse(), tariffs: unordered });
      const played = ["/v1/rewards", "/v1/tariffs"].map((url) => api.handle({ method: "GET", url }) as PlayedAnswer);
      api.state.signedIn = false;
      played.push(...["/v1/rewards", "/v1/tariffs"].map((url) => api.handle({ method: "GET", url }) as PlayedAnswer));
      expect(played.map((answer) => ({ status: answer.status, body: json(answer.body) }))).toEqual(server);
    } finally {
      await world.env.owner.query("delete from app.reward where code like 'probe_%'");
      await world.env.owner.query("delete from app.tariff where source = 'invented'");
      await world.env.owner.query("delete from app.product where code like 'probe_%'");
      await world.env.owner.query("delete from app.age_group where code like 'probe_%'");
    }
  });
});

describe("what the played API plays", () => {
  it("plays only routes the server has, and refuses loudly one it does not play", () => {
    const known = new Set(serverRoutes.map((route) => route.operationId));
    expect([...playedOperations].filter((operation) => !known.has(operation))).toEqual([]);
    const api = playedApi({ today });
    for (const route of serverRoutes.filter((r) => !playedOperations.has(r.operationId))) {
      const url = route.path.replace(/\{\w+\}/g, randomUUID());
      expect(() => api.handle({ method: route.method.toUpperCase(), url }), route.operationId).toThrow(/does not play/);
    }
  });
});

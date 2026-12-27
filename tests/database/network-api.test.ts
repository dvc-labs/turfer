// The API of step 3.4, against a real Postgres and the real app: the lines,
// stops, routes and segments a Turfer adds. Each route has an IDOR test with
// two users, a segment that two lines share exists once, and what a ride or a
// route still uses cannot disappear. All data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Segment, segmentsOnRoute, stopPair } from "@turfer/core";
import { TestClock } from "../../apps/server/src/clock.ts";
import { type IdorSetup, idorSuite } from "../http/idor.ts";
import { type Turfer, type Turfers, codeOf, startTurfers } from "./turfers.ts";

let world: Turfers;
// From the catalogue: visible to everyone, changed by no Turfer.
let line: string;
let stops: [string, string, string];
const turfer = () => world.turfer();

beforeAll(async () => {
  world = await startTurfers(new TestClock("2026-12-20T10:00:00Z"));
  ({ line, stops } = world);
});
afterAll(() => world.close());

interface Row {
  version: number;
  deleted: boolean;
  [field: string]: unknown;
}
interface Named extends Row {
  id: string;
}

const bodies = {
  lines: { public_number: "70a", mode: "bus" },
  stops: { name: "Teststad Brug", municipality: null },
};

async function put(t: Turfer, url: string, payload: object) {
  const response = await t.call("PUT", url, { base_version: 0, ...payload });
  return { response, row: response.json<Named>() };
}

const wipe = (t: Turfer, url: string, version: number) => t.call("DELETE", `${url}?base_version=${String(version)}`);

const putLine = (t: Turfer, overrides: object = {}, id: string = randomUUID()) =>
  put(t, `/v1/lines/${id}`, { ...bodies.lines, ...overrides });
const putStop = (t: Turfer, overrides: object = {}, id: string = randomUUID()) =>
  put(t, `/v1/stops/${id}`, { ...bodies.stops, ...overrides });
const putRoute = (t: Turfer, overrides: object = {}, id: string = randomUUID()) =>
  put(t, `/v1/routes/${id}`, { line_id: line, stop_ids: stops, ...overrides });
const segmentUrl = (a: string, b: string) => `/v1/segments/${a}/${b}`;
const putSegment = (t: Turfer, a: string, b: string, overrides: object = {}) =>
  put(t, segmentUrl(a, b), { distance_m: 600, duration_s: 120, ...overrides });

const putRide = (t: Turfer, overrides: object = {}, id: string = randomUUID()) =>
  put(t, `/v1/rides/${id}`, {
    service_date: "2026-12-14",
    line_id: line,
    route_id: null,
    from_stop_id: stops[0],
    to_stop_id: stops[1],
    planned_departure: null,
    planned_arrival: null,
    departure_delay_min: null,
    arrival_delay_min: null,
    distance_m: null,
    detour: false,
    vehicle_number: null,
    wallet_item_id: null,
    note: null,
    ...overrides,
  });

async function ownStops(t: Turfer, ...names: string[]) {
  const made = [];
  for (const name of names) made.push((await putStop(t, { name })).row);
  return made;
}

const list = async <T = Named>(t: Turfer, what: "lines" | "stops" | "routes" | "segments") =>
  (await t.call("GET", `/v1/${what}`)).json<T[]>();

// A limit of the admin, for as long as the work takes.
async function withSetting(key: string, value: number, work: () => Promise<void>) {
  await world.env.owner.query("insert into app.setting (key, value) values ($1, $2::jsonb)", [key, String(value)]);
  try {
    await work();
  } finally {
    await world.env.owner.query("delete from app.setting where key = $1", [key]);
  }
}

describe("a segment that two lines share", () => {
  // Done when: a segment on two lines exists once, and both routes show it.
  it("exists once, and both routes show it, also the one that runs the other way", async () => {
    const t = await turfer();
    const first = (await putLine(t, { public_number: "70a" })).row;
    const second = (await putLine(t, { public_number: "70b" })).row;
    const [station, market, church, bridge] = await ownStops(t, "Station", "Markt", "Kerk", "Brug");
    await putRoute(t, { line_id: first.id, stop_ids: [station!.id, market!.id, church!.id] });
    await putRoute(t, { line_id: second.id, stop_ids: [bridge!.id, church!.id, market!.id] });

    const typed = await putSegment(t, market!.id, church!.id, { distance_m: 600, duration_s: 120 });
    // On the other line, the other way round: the same segment, so a change of it.
    const changed = await putSegment(t, church!.id, market!.id, { distance_m: 650, duration_s: 0, base_version: typed.row.version });

    expect([typed.response.statusCode, changed.response.statusCode]).toEqual([200, 200]);
    const segments = await list<Segment>(t, "segments");
    expect(segments).toEqual([changed.row]);
    const rows = await world.env.owner.query("select 1 from app.segment where profile_id = $1", [t.profileId]);
    expect(rows.rows).toHaveLength(1);

    const routes = await list<Named & { stop_ids: string[] }>(t, "routes");
    expect(routes).toHaveLength(2);
    for (const route of routes) {
      const shown = segmentsOnRoute(route.stop_ids, segments).map((part) => part.segment?.distance_m ?? null);
      expect(shown.sort(), "the segments of a route").toEqual([650, null].sort());
    }
  });

  it("is made once when two devices type it at the same moment, each in its own direction", async () => {
    const t = await turfer();
    const both = await Promise.all([
      putSegment(t, stops[0], stops[1], { distance_m: 400 }),
      putSegment(t, stops[1], stops[0], { distance_m: 500 }),
    ]);

    expect(both.map(({ response }) => response.statusCode).sort()).toEqual([200, 409]);
    expect(await list(t, "segments")).toHaveLength(1);
  });
});

describe("lines", () => {
  it("come back as written, are changed with their version and wiped as a tombstone", async () => {
    const t = await turfer();
    const made = await putLine(t);
    const url = `/v1/lines/${made.row.id}`;
    expect(made.row).toEqual({ id: made.row.id, public_number: "70a", mode: "bus", version: expect.any(Number) as number, deleted: false });

    const changed = await putLine(t, { mode: "tram", base_version: made.row.version }, made.row.id);
    expect(changed.row).toMatchObject({ mode: "tram" });
    expect(codeOf((await putLine(t, { public_number: "9", base_version: made.row.version }, made.row.id)).response)).toEqual([409, "version_conflict"]);
    expect(await list(t, "lines")).toEqual([changed.row]);

    const wiped = await wipe(t, url, changed.row.version);
    expect(wiped.json()).toMatchObject({ id: made.row.id, deleted: true });
    expect(await list(t, "lines")).toEqual([]);
    const back = await putLine(t, { base_version: wiped.json<Row>().version }, made.row.id);
    expect(back.row).toMatchObject({ id: made.row.id, deleted: false });
  });

  it("give the same answer to the same write sent twice", async () => {
    const t = await turfer();
    const made = await putLine(t);
    const again = await putLine(t, {}, made.row.id);

    expect(again.response.statusCode).toBe(200);
    expect(again.row).toEqual(made.row);
  });
});

describe("stops", () => {
  // A stop takes its live segments along, in the one transaction of its
  // wipe, and the answer names them, each only as its tombstone: an undo
  // brings back those and no other (Beslissingen 2026-12-27). A segment wiped
  // before is no part of it. A wipe sent again gives the same answer.
  it("are wiped with their live segments, and the answer names those, also when sent again", async () => {
    const t = await turfer();
    const [stop, near, far, other] = await ownStops(t, "W-halte", "W-buur", "W-ver", "W-ander");
    const along = [(await putSegment(t, stop!.id, near!.id)).row, (await putSegment(t, far!.id, stop!.id)).row];
    const before = (await putSegment(t, stop!.id, other!.id)).row;
    await wipe(t, segmentUrl(stop!.id, other!.id), before.version);
    const elsewhere = (await putSegment(t, near!.id, far!.id)).row;
    const { cursor } = (await t.call("GET", "/v1/changes?since=0")).json<{ cursor: number }>();

    const answer = (await wipe(t, `/v1/stops/${stop!.id}`, stop!.version)).json<{ id: string; version: number; deleted: boolean; segments: Row[] }>();

    // With nothing written in between, the wipe takes the numbers right
    // after the cursor of a read, its segments first and the stop last: the
    // list relies on that to know that the values it read are still those
    // the segments held (apps/web/src/routes.ts).
    expect(answer.version - answer.segments.length).toBe(cursor + 1);

    const pairs = (rows: Row[]) => rows.map((row) => `${String(row["stop_a_id"])} ${String(row["stop_b_id"])}`).sort();
    expect(Object.keys(answer).sort()).toEqual(["deleted", "id", "segments", "version"]);
    expect(answer).toMatchObject({ id: stop!.id, deleted: true });
    expect(pairs(answer.segments)).toEqual(pairs(along));
    for (const segment of answer.segments) {
      expect(Object.keys(segment).sort()).toEqual(["deleted", "stop_a_id", "stop_b_id", "version"]);
      expect(segment).toMatchObject({ deleted: true });
      expect(segment.version).toBeLessThan(answer.version);
    }
    expect(answer.segments.map((segment) => segment.version)).toEqual(answer.segments.map((segment) => segment.version).sort((a, b) => a - b));
    expect((await wipe(t, `/v1/stops/${stop!.id}`, stop!.version)).json()).toEqual(answer);
    const live = await list<Row>(t, "segments");
    expect(pairs(live)).toEqual(pairs([elsewhere]));
  });

  it("come back as written, and keep their id under another name, so that every route and ride follows", async () => {
    const t = await turfer();
    const made = await putStop(t, { name: " Teststad Brug ", municipality: "Teststad" });
    expect(made.row).toEqual({
      id: made.row.id,
      name: "Teststad Brug",
      municipality: "Teststad",
      version: expect.any(Number) as number,
      deleted: false,
    });
    const route = await putRoute(t, { stop_ids: [stops[0], made.row.id] });
    const ride = await putRide(t, { to_stop_id: made.row.id });

    const renamed = await putStop(t, { name: "Teststad Kaai", municipality: "Teststad", base_version: made.row.version }, made.row.id);
    expect(renamed.row).toMatchObject({ id: made.row.id, name: "Teststad Kaai" });
    expect(ride.row["to_stop_id"]).toBe(made.row.id);
    expect((await list(t, "routes"))[0]).toEqual(route.row);
  });

  it("exist once per name and municipality, however the name is typed", async () => {
    const t = await turfer();
    const other = await turfer();
    const made = await putStop(t, { name: "Teststad Sint-Jan" });

    expect(codeOf((await putStop(t, { name: "teststad SINT JAN" })).response)).toEqual([409, "stop_name_taken"]);
    expect((await putStop(t, { name: "Teststad Sint-Jan", municipality: "Voorbeeldgem" })).response.statusCode).toBe(200);
    expect((await putStop(other, { name: "Teststad Sint-Jan" })).response.statusCode).toBe(200);
    // Another way to write its own name is no second stop.
    const respelled = await putStop(t, { name: "Teststad Sint Jan", base_version: made.row.version }, made.row.id);
    expect(respelled.response.statusCode).toBe(200);
    // Nor can another stop be renamed to it.
    const bridge = await putStop(t);
    expect(codeOf((await putStop(t, { name: "Teststad Sint-Jan", base_version: bridge.row.version }, bridge.row.id)).response)).toEqual([
      409,
      "stop_name_taken",
    ]);
  });

  it("are made once when two devices add the same one at the same moment", async () => {
    const t = await turfer();
    const both = await Promise.all([putStop(t), putStop(t)]);

    expect(both.map(({ response }) => response.statusCode).sort()).toEqual([200, 409]);
  });

  it("free their name when wiped, and take their segments with them", async () => {
    const t = await turfer();
    const made = await putStop(t);
    await putSegment(t, stops[0], made.row.id);
    const kept = await putSegment(t, stops[0], stops[1]);

    expect((await wipe(t, `/v1/stops/${made.row.id}`, made.row.version)).statusCode).toBe(200);
    expect(await list(t, "segments")).toEqual([kept.row]);
    const next = await putStop(t);
    expect(next.response.statusCode).toBe(200);
    // The first one cannot come back beside it.
    const wiped = (await t.call("GET", "/v1/changes?since=0")).json<{ stops: Named[] }>().stops.find((stop) => stop.id === made.row.id);
    expect(codeOf((await putStop(t, { base_version: wiped!.version }, made.row.id)).response)).toEqual([409, "stop_name_taken"]);
  });
});

describe("routes", () => {
  it("keep their stops in order, also after a stop moves", async () => {
    const t = await turfer();
    const made = await putRoute(t);
    expect(made.row).toEqual({
      id: made.row.id,
      line_id: line,
      stop_ids: stops,
      version: expect.any(Number) as number,
      deleted: false,
    });

    const order = [stops[2], stops[0], stops[1]];
    const moved = await putRoute(t, { stop_ids: order, base_version: made.row.version }, made.row.id);
    expect(moved.row).toMatchObject({ stop_ids: order });
    expect(moved.row.version).toBeGreaterThan(made.row.version);
    expect(await list(t, "routes")).toEqual([moved.row]);
    expect(codeOf((await putRoute(t, { base_version: made.row.version }, made.row.id)).response)).toEqual([409, "version_conflict"]);

    const wiped = await wipe(t, `/v1/routes/${made.row.id}`, moved.row.version);
    expect(wiped.json()).toMatchObject({ id: made.row.id, deleted: true });
    expect(await list(t, "routes")).toEqual([]);
  });

  it("give the same answer to the same write sent twice, and a conflict to another order", async () => {
    const t = await turfer();
    const made = await putRoute(t);

    expect((await putRoute(t, {}, made.row.id)).row).toEqual(made.row);
    expect(codeOf((await putRoute(t, { stop_ids: [stops[1], stops[0], stops[2]] }, made.row.id)).response)).toEqual([409, "version_conflict"]);
  });

  it("take each stop once", async () => {
    const t = await turfer();

    expect(codeOf((await putRoute(t, { stop_ids: [stops[0], stops[1], stops[0]] })).response)).toEqual([400, "route_stop_twice"]);
  });

  it("take only lines and stops that the Turfer may see and that still exist", async () => {
    const a = await turfer();
    const b = await turfer();
    const ownLine = (await putLine(a)).row;
    const ownStop = (await putStop(a)).row;

    expect(codeOf((await putRoute(b, { line_id: ownLine.id })).response)).toEqual([400, "reference_not_found"]);
    expect(codeOf((await putRoute(b, { stop_ids: [stops[0], ownStop.id] })).response)).toEqual([400, "reference_not_found"]);
    expect(await list(b, "routes")).toEqual([]);

    await wipe(a, `/v1/lines/${ownLine.id}`, ownLine.version);
    await wipe(a, `/v1/stops/${ownStop.id}`, ownStop.version);
    expect(codeOf((await putRoute(a, { line_id: ownLine.id })).response)).toEqual([400, "reference_not_found"]);
    expect(codeOf((await putRoute(a, { stop_ids: [stops[0], ownStop.id] })).response)).toEqual([400, "reference_not_found"]);
  });

  it("stay on their line once a ride took them", async () => {
    const t = await turfer();
    const other = (await putLine(t)).row;
    const made = await putRoute(t);
    const moved = await putRoute(t, { line_id: other.id, base_version: made.row.version }, made.row.id);
    expect(moved.row).toMatchObject({ line_id: other.id });

    await putRide(t, { line_id: other.id, route_id: made.row.id });
    expect(codeOf((await putRoute(t, { base_version: moved.row.version }, made.row.id)).response)).toEqual([409, "in_use"]);
  });
});

describe("what is still in use", () => {
  it("a line or a stop on a route cannot be wiped until the route is", async () => {
    const t = await turfer();
    const ownLine = (await putLine(t)).row;
    const ownStop = (await putStop(t)).row;
    const route = (await putRoute(t, { line_id: ownLine.id, stop_ids: [ownStop.id, stops[0]] })).row;

    expect(codeOf(await wipe(t, `/v1/lines/${ownLine.id}`, ownLine.version))).toEqual([409, "in_use"]);
    expect(codeOf(await wipe(t, `/v1/stops/${ownStop.id}`, ownStop.version))).toEqual([409, "in_use"]);
    await wipe(t, `/v1/routes/${route.id}`, route.version);
    expect((await wipe(t, `/v1/lines/${ownLine.id}`, ownLine.version)).statusCode).toBe(200);
    expect((await wipe(t, `/v1/stops/${ownStop.id}`, ownStop.version)).statusCode).toBe(200);
  });

  it("a line or a stop of a ride cannot be wiped until the ride is, so an old ride keeps its names", async () => {
    const t = await turfer();
    const ownLine = (await putLine(t)).row;
    const [from, to] = await ownStops(t, "Kerk", "Brug");
    const ride = (await putRide(t, { line_id: ownLine.id, from_stop_id: from!.id, to_stop_id: to!.id })).row;

    for (const url of [`/v1/lines/${ownLine.id}`, `/v1/stops/${from!.id}`, `/v1/stops/${to!.id}`]) {
      const { version } = [ownLine, from!, to!].find((row) => url.endsWith(row.id))!;
      expect(codeOf(await wipe(t, url, version)), url).toEqual([409, "in_use"]);
    }
    await wipe(t, `/v1/rides/${ride.id}`, ride.version);
    expect((await wipe(t, `/v1/stops/${from!.id}`, from!.version)).statusCode).toBe(200);
    // The ride cannot come back without its stop, nor can a new ride use it.
    expect(codeOf((await putRide(t, { from_stop_id: from!.id })).response)).toEqual([400, "reference_not_found"]);
  });

  it("a ride keeps the route it took after that route is wiped, and no new ride takes it", async () => {
    const t = await turfer();
    const route = (await putRoute(t)).row;
    const ride = (await putRide(t, { route_id: route.id })).row;
    await wipe(t, `/v1/routes/${route.id}`, route.version);

    const changed = await putRide(t, { route_id: route.id, detour: true, base_version: ride.version }, ride.id);
    expect(changed.row).toMatchObject({ route_id: route.id, detour: true });
    expect(codeOf((await putRide(t, { route_id: route.id })).response)).toEqual([400, "reference_not_found"]);
  });

  // A ride rides between two stops of its route: a route without them would
  // make every later sum of its segments wrong. Only a route that is new to
  // the ride is checked, as with a wiped route: a ride that had the route
  // keeps it, also once the route lost one of its stops.
  it("a ride takes a route only with both its stops on it, and keeps one it had", async () => {
    const t = await turfer();
    const route = (await putRoute(t, { stop_ids: [stops[0], stops[2]] })).row;

    expect(codeOf((await putRide(t, { route_id: route.id })).response)).toEqual([400, "reference_not_found"]);
    const otherPair = { route_id: route.id, from_stop_id: stops[1], to_stop_id: stops[2] };
    expect(codeOf((await putRide(t, otherPair)).response)).toEqual([400, "reference_not_found"]);
    const ride = (await putRide(t, { route_id: route.id, to_stop_id: stops[2] })).row;
    // The other way along the route.
    const back = { route_id: route.id, from_stop_id: stops[2], to_stop_id: stops[0], service_date: "2026-12-15" };
    expect((await putRide(t, back)).response.statusCode).toBe(200);

    const shorter = await putRoute(t, { stop_ids: [stops[0], stops[1]], base_version: route.version }, route.id);
    expect(shorter.response.statusCode).toBe(200);
    const kept = await putRide(t, { route_id: route.id, to_stop_id: stops[2], vehicle_number: "4021", base_version: ride.version }, ride.id);
    expect(kept.row).toMatchObject({ route_id: route.id, vehicle_number: "4021" });
    const later = { route_id: route.id, to_stop_id: stops[2], service_date: "2026-12-16" };
    expect(codeOf((await putRide(t, later)).response)).toEqual([400, "reference_not_found"]);
  });
});

describe("segments", () => {
  it("come back per pair of stops, in one order, with unknown values empty", async () => {
    const t = await turfer();
    const [a, b] = stopPair(stops[0], stops[1]);
    const made = await putSegment(t, b, a, { distance_m: null, duration_s: 0 });

    expect(made.row).toEqual({
      stop_a_id: a,
      stop_b_id: b,
      distance_m: null,
      duration_s: 0,
      version: expect.any(Number) as number,
      deleted: false,
    });
    expect((await putSegment(t, a, b, { distance_m: null, duration_s: 0 })).row).toEqual(made.row);
  });

  it("are wiped as a tombstone and come back on the same row", async () => {
    const t = await turfer();
    const made = await putSegment(t, stops[0], stops[1]);
    const wiped = await wipe(t, segmentUrl(stops[1], stops[0]), made.row.version);
    expect(wiped.json()).toMatchObject({ deleted: true });
    expect(await list(t, "segments")).toEqual([]);

    const back = await putSegment(t, stops[0], stops[1], { distance_m: 700, base_version: wiped.json<Row>().version });
    expect(back.row).toMatchObject({ distance_m: 700, deleted: false });
    const rows = await world.env.owner.query("select 1 from app.segment where profile_id = $1", [t.profileId]);
    expect(rows.rows).toHaveLength(1);
  });

  it("join two different stops that exist", async () => {
    const t = await turfer();

    expect(codeOf((await putSegment(t, stops[0], stops[0])).response)).toEqual([400, "validation_failed"]);
    expect(codeOf((await putSegment(t, stops[0], randomUUID())).response)).toEqual([404, "not_found"]);
    const gone = (await putStop(t)).row;
    await wipe(t, `/v1/stops/${gone.id}`, gone.version);
    expect(codeOf((await putSegment(t, stops[0], gone.id)).response)).toEqual([404, "not_found"]);
  });
});

describe("the catalogue", () => {
  it("is not listed among one's own, and no Turfer changes or wipes it", async () => {
    const t = await turfer();
    const route = await world.env.owner.query<{ id: string }>(
      "insert into app.route (source, source_id, line_id) values ('delijn', $1, $2) returning id",
      [randomUUID(), line],
    );
    const [a, b] = stopPair(stops[1], stops[2]);
    await world.env.owner.query("insert into app.segment (stop_a_id, stop_b_id, distance_m) values ($1, $2, 800)", [a, b]);

    for (const what of ["lines", "stops", "routes", "segments"] as const) expect(await list(t, what), what).toEqual([]);
    expect((await t.call("GET", "/v1/changes?since=0")).json()).toMatchObject({ lines: [], stops: [], routes: [], segments: [] });
    for (const base_version of [0, 1]) {
      expect(codeOf((await putLine(t, { base_version }, line)).response)).toEqual([404, "not_found"]);
      expect(codeOf((await putStop(t, { base_version }, stops[0])).response)).toEqual([404, "not_found"]);
      expect(codeOf((await putRoute(t, { base_version }, route.rows[0]!.id)).response)).toEqual([404, "not_found"]);
    }
    for (const url of [`/v1/lines/${line}`, `/v1/stops/${stops[0]}`, `/v1/routes/${route.rows[0]!.id}`, segmentUrl(a, b)]) {
      expect(codeOf(await wipe(t, url, 1)), url).toEqual([404, "not_found"]);
    }
  });
});

describe("limits per account, from the settings", () => {
  for (const [key, code, make] of [
    ["own_lines", "line_limit_reached", (t: Turfer, n: number, id?: string) => putLine(t, { public_number: String(n) }, id)],
    ["own_stops", "stop_limit_reached", (t: Turfer, n: number, id?: string) => putStop(t, { name: `Halte ${String(n)}` }, id)],
    ["own_routes", "route_limit_reached", (t: Turfer, _n: number, id?: string) => putRoute(t, {}, id)],
  ] as const) {
    it(`${key}: refuses one more with ${code}, and wiping one makes room`, async () => {
      const t = await turfer();
      await withSetting(key, 2, async () => {
        const first = await make(t, 1);
        await make(t, 2);

        expect(codeOf((await make(t, 3)).response)).toEqual([409, code]);
        // The same write sent again still gets its answer.
        expect((await make(t, 1, first.row.id)).response.statusCode).toBe(200);
        const what = key.slice("own_".length);
        const wiped = await wipe(t, `/v1/${what}/${first.row.id}`, first.row.version);
        expect(wiped.statusCode).toBe(200);
        expect((await make(t, 3)).response.statusCode).toBe(200);
        // Full again, so the wiped one cannot come back.
        const back = { ...first.row, base_version: wiped.json<Row>().version };
        expect(codeOf((await put(t, `/v1/${what}/${first.row.id}`, back)).response)).toEqual([409, code]);
      });
    });
  }

  it("own_segments: refuses one more, and lets one that exists be changed", async () => {
    const t = await turfer();
    await withSetting("own_segments", 1, async () => {
      const first = await putSegment(t, stops[0], stops[1]);

      expect(codeOf((await putSegment(t, stops[1], stops[2])).response)).toEqual([409, "segment_limit_reached"]);
      expect((await putSegment(t, stops[0], stops[1], { distance_m: 50, base_version: first.row.version })).response.statusCode).toBe(200);
    });
  });

  it("stops_per_route: refuses a longer route", async () => {
    const t = await turfer();
    await withSetting("stops_per_route", 2, async () => {
      expect((await putRoute(t, { stop_ids: [stops[0], stops[1]] })).response.statusCode).toBe(200);
      expect(codeOf((await putRoute(t)).response)).toEqual([409, "route_too_long"]);
    });
  });

  it("count the own rows only, and never those of someone else", async () => {
    const a = await turfer();
    const b = await turfer();
    await withSetting("own_stops", 1, async () => {
      expect((await putStop(a)).response.statusCode).toBe(200);
      expect((await putStop(b)).response.statusCode).toBe(200);
    });
  });

  it("let no more through when several arrive at the same moment", async () => {
    const t = await turfer();
    await withSetting("own_routes", 3, async () => {
      const all = await Promise.all(Array.from({ length: 5 }, () => putRoute(t)));

      expect(all.map(({ response }) => response.statusCode).sort()).toEqual([200, 200, 200, 409, 409]);
    });
  });
});

describe("changes since a cursor", () => {
  it("bring lines, stops, routes and segments to the other devices, wiped ones as tombstones", async () => {
    const t = await turfer();
    const { cursor } = (await t.call("GET", "/v1/changes?since=0")).json<{ cursor: number }>();
    const ownLine = (await putLine(t)).row;
    const [from, to, gone] = await ownStops(t, "Kerk", "Brug", "Park");
    const route = (await putRoute(t, { line_id: ownLine.id, stop_ids: [from!.id, to!.id] })).row;
    const segment = (await putSegment(t, from!.id, to!.id)).row;
    // The answer to the wipe of a stop also names the segments it took along;
    // the list of changes has each row once, the stop as its tombstone.
    const { segments: tookAlong, ...wiped } = (await wipe(t, `/v1/stops/${gone!.id}`, gone!.version)).json<Named & { segments: unknown[] }>();

    const changes = (await t.call("GET", `/v1/changes?since=${String(cursor)}`)).json<unknown>();
    expect(changes).toMatchObject({ lines: [ownLine], stops: [from, to, wiped], routes: [route], segments: [segment] });
    expect(wiped.deleted).toBe(true);
    expect(tookAlong).toEqual([]);
  });

  // Review of phase 3: a wiped row came back whole with every full sync, its
  // name and all. The answer to a wipe and the list of changes give only
  // which row, its version and that it is wiped.
  it("give a wiped line, stop, route, segment and colour only as its tombstone", async () => {
    const t = await turfer();
    const ownLine = (await putLine(t, { public_number: "B-test" })).row;
    const [from, to] = await ownStops(t, "B-halte 1", "B-halte 2");
    const route = (await putRoute(t, { line_id: ownLine.id, stop_ids: [from!.id, to!.id] })).row;
    const segment = (await putSegment(t, from!.id, to!.id)).row;
    const colour = (await put(t, `/v1/line-colors/${ownLine.id}`, { color: "#E40521" })).row;

    // In an order the rules allow: nothing that is in use is wiped.
    const answers = [
      await wipe(t, `/v1/line-colors/${ownLine.id}`, colour.version),
      await wipe(t, segmentUrl(from!.id, to!.id), segment.version),
      await wipe(t, `/v1/routes/${route.id}`, route.version),
      await wipe(t, `/v1/stops/${from!.id}`, from!.version),
      await wipe(t, `/v1/stops/${to!.id}`, to!.version),
      await wipe(t, `/v1/lines/${ownLine.id}`, ownLine.version),
    ].map((response) => response.json<Row>());
    const [colourGone, segmentGone, routeGone, fromGone, toGone, lineGone] = answers;

    expect(colourGone).toEqual({ line_id: ownLine.id, version: colourGone!.version, deleted: true });
    expect(segmentGone).toEqual({ stop_a_id: segment["stop_a_id"], stop_b_id: segment["stop_b_id"], version: segmentGone!.version, deleted: true });
    expect(routeGone).toEqual({ id: route.id, version: routeGone!.version, deleted: true });
    // A stop names the segments its wipe took along: none here, the one it
    // had was wiped before.
    expect(fromGone).toEqual({ id: from!.id, version: fromGone!.version, deleted: true, segments: [] });
    expect(lineGone).toEqual({ id: ownLine.id, version: lineGone!.version, deleted: true });
    const all = (await t.call("GET", "/v1/changes?since=0")).json<Record<string, unknown>>();
    expect(all).toMatchObject({
      line_colors: [colourGone],
      segments: [segmentGone],
      routes: [routeGone],
      stops: [
        { id: from!.id, version: fromGone!.version, deleted: true },
        { id: to!.id, version: toGone!.version, deleted: true },
      ],
      lines: [lineGone],
    });
    expect(JSON.stringify(all)).not.toMatch(/B-halte|B-test|E40521/);
  });

  // Moving a stop changes only the rows of route_stop; the route has the version.
  it("bring a route whose stops changed order", async () => {
    const t = await turfer();
    const made = (await putRoute(t)).row;
    const { cursor } = (await t.call("GET", "/v1/changes?since=0")).json<{ cursor: number }>();
    const moved = (await putRoute(t, { stop_ids: [stops[1], stops[0], stops[2]], base_version: made.version }, made.id)).row;

    expect((await t.call("GET", `/v1/changes?since=${String(cursor)}`)).json()).toMatchObject({ routes: [moved] });
  });
});

describe("another user", () => {
  // What A made, with an own line and own stops, and B signed in beside A.
  async function owned() {
    const a = await turfer();
    const b = await turfer();
    const ownLine = (await putLine(a)).row;
    const [from, to, loose] = await ownStops(a, "Kerk", "Brug", "Park");
    const looseLine = (await putLine(a, { public_number: "70b" })).row;
    const route = (await putRoute(a, { line_id: ownLine.id, stop_ids: [from!.id, to!.id] })).row;
    const segment = (await putSegment(a, from!.id, to!.id)).row;
    const users = { app: a.app, owner: { headers: a.headers() }, other: { headers: b.headers() } };
    return { users, b, ownLine, looseLine, from: from!, to: to!, loose: loose!, route, segment };
  }
  const readAll = { method: "GET", url: "/v1/changes?since=0" } as const;

  idorSuite("listLines", async () => {
    const { users, b, ownLine } = await owned();
    await putLine(b);
    return { ...users, request: { method: "GET", url: "/v1/lines" }, ownerMarks: [ownLine.id] } satisfies IdorSetup;
  });
  idorSuite("listStops", async () => {
    const { users, b, from, to } = await owned();
    await putStop(b);
    return { ...users, request: { method: "GET", url: "/v1/stops" }, ownerMarks: [from.id, to.id] } satisfies IdorSetup;
  });
  idorSuite("listRoutes", async () => {
    const { users, b, route, from } = await owned();
    await putRoute(b);
    return { ...users, request: { method: "GET", url: "/v1/routes" }, ownerMarks: [route.id, from.id] } satisfies IdorSetup;
  });
  idorSuite("listSegments", async () => {
    const { users, b, from, to } = await owned();
    await putSegment(b, stops[0], stops[1]);
    return { ...users, request: { method: "GET", url: "/v1/segments" }, ownerMarks: [from.id, to.id] } satisfies IdorSetup;
  });
  idorSuite("listChanges", async () => {
    const { users, ownLine, from, route } = await owned();
    return { ...users, request: readAll, ownerMarks: [ownLine.id, from.id, route.id] } satisfies IdorSetup;
  });

  // Once with the version of the owner's row, and once as a new row with the
  // owner's id: the id is taken, and nothing of the owner's shows or changes.
  idorSuite("putLine", async () => {
    const { users, ownLine } = await owned();
    const payload = { public_number: "99", mode: "tram", base_version: ownLine.version };
    return { ...users, request: { method: "PUT", url: `/v1/lines/${ownLine.id}`, payload }, read: readAll } satisfies IdorSetup;
  });
  idorSuite("putLine", async () => {
    const { users, ownLine } = await owned();
    return {
      ...users,
      request: { method: "PUT", url: `/v1/lines/${ownLine.id}`, payload: { ...bodies.lines, base_version: 0 } },
      read: readAll,
    } satisfies IdorSetup;
  });
  idorSuite("putStop", async () => {
    const { users, from } = await owned();
    const payload = { name: "Overgenomen", municipality: null, base_version: from.version };
    return { ...users, request: { method: "PUT", url: `/v1/stops/${from.id}`, payload }, read: readAll } satisfies IdorSetup;
  });
  idorSuite("putStop", async () => {
    const { users, from } = await owned();
    const payload = { name: "Kerk", municipality: null, base_version: 0 };
    return { ...users, request: { method: "PUT", url: `/v1/stops/${from.id}`, payload }, read: readAll } satisfies IdorSetup;
  });
  // On the stops of the catalogue, which B may use: only the route is A's.
  idorSuite("putRoute", async () => {
    const { users, route } = await owned();
    const payload = { line_id: line, stop_ids: stops, base_version: route.version };
    return { ...users, request: { method: "PUT", url: `/v1/routes/${route.id}`, payload }, read: readAll } satisfies IdorSetup;
  });
  idorSuite("putRoute", async () => {
    const a = await turfer();
    const b = await turfer();
    const { row } = await putRoute(a);
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "PUT", url: `/v1/routes/${row.id}`, payload: { line_id: line, stop_ids: stops, base_version: 0 } },
      read: readAll,
    } satisfies IdorSetup;
  });
  idorSuite("putSegment", async () => {
    const { users, from, to, segment } = await owned();
    const payload = { distance_m: 1, duration_s: 1, base_version: segment.version };
    return { ...users, request: { method: "PUT", url: segmentUrl(from.id, to.id), payload }, read: readAll } satisfies IdorSetup;
  });
  // A first segment at a stop of A's: B hears the same as for no stop at all.
  idorSuite("putSegment", async () => {
    const { users, from, loose } = await owned();
    const payload = { distance_m: 1, duration_s: 1, base_version: 0 };
    return { ...users, request: { method: "PUT", url: segmentUrl(from.id, loose.id), payload }, read: readAll } satisfies IdorSetup;
  });

  idorSuite("deleteLine", async () => {
    const { users, looseLine: { id, version } } = await owned();
    return { ...users, request: { method: "DELETE", url: `/v1/lines/${id}?base_version=${String(version)}` }, read: readAll } satisfies IdorSetup;
  });
  idorSuite("deleteStop", async () => {
    const { users, loose: { id, version } } = await owned();
    return { ...users, request: { method: "DELETE", url: `/v1/stops/${id}?base_version=${String(version)}` }, read: readAll } satisfies IdorSetup;
  });
  idorSuite("deleteRoute", async () => {
    const { users, route: { id, version } } = await owned();
    return { ...users, request: { method: "DELETE", url: `/v1/routes/${id}?base_version=${String(version)}` }, read: readAll } satisfies IdorSetup;
  });
  idorSuite("deleteSegment", async () => {
    const { users, from, to, segment } = await owned();
    const url = `${segmentUrl(from.id, to.id)}?base_version=${String(segment.version)}`;
    return { ...users, request: { method: "DELETE", url }, read: readAll } satisfies IdorSetup;
  });

  // Whether B uses the same stops says nothing about A's rows: B's own
  // segment between two shared stops is B's alone.
  it("has segments of their own between the same stops of the catalogue", async () => {
    const a = await turfer();
    const b = await turfer();
    const mine = await putSegment(a, stops[0], stops[1], { distance_m: 400 });
    const theirs = await putSegment(b, stops[0], stops[1], { distance_m: 900 });

    expect(theirs.response.statusCode).toBe(200);
    expect(await list(a, "segments")).toEqual([mine.row]);
    expect(await list(b, "segments")).toEqual([theirs.row]);
  });
});

// Export and import through the API (step 3.8): GET /v1/export gives the
// account's own data in the format of packages/core, POST /v1/import/preview
// says what an import would do without writing, and POST /v1/import writes
// it in one transaction. On a real Postgres, with two invented Turfers.
// All data is made up.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { type ExportFile, type ImportResult, exportVersion, readExport } from "@turfer/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestClock } from "../../apps/server/src/clock.ts";
import { type IdorSetup, idorSuite } from "../http/idor.ts";
import { origin } from "./google.ts";
import { type Turfer, type Turfers, codeOf, startTurfers } from "./turfers.ts";

let world: Turfers;

// 11:00 on 20 December 2026 in Brussels.
const clock = new TestClock("2026-12-20T10:00:00Z");

beforeAll(async () => {
  world = await startTurfers(clock);
});

afterAll(() => world.close());

const ok = <T>(response: { statusCode: number; json: <R>() => R; body: string }): T => {
  expect(response.statusCode, response.body).toBe(200);
  return response.json<T>();
};

const cursorOf = async (t: Turfer) => ok<{ cursor: number }>(await t.call("GET", "/v1/changes?since=0")).cursor;
const exported = async (t: Turfer) => ok<ExportFile>(await t.call("GET", "/v1/export"));
const preview = (t: Turfer, file: unknown, keep_file: unknown[] = []) => t.call("POST", "/v1/import/preview", { file, keep_file });
const imported = (t: Turfer, file: unknown, keep_file: unknown[] = []) => t.call("POST", "/v1/import", { file, keep_file });

// An account of one's own: two lines, one with a colour, three stops, a
// route with its two segments, and three rides, one with a note.
async function filled(t: Turfer) {
  const [bus, tram, station, market, church, route] = Array.from({ length: 6 }, () => randomUUID());
  const put = async (url: string, payload: object) => ok<{ version: number }>(await t.call("PUT", url, payload));
  await put(`/v1/lines/${bus!}`, { public_number: "3", mode: "bus", base_version: 0 });
  await put(`/v1/lines/${tram!}`, { public_number: "70a", mode: "tram", base_version: 0 });
  await put(`/v1/line-colors/${bus!}`, { color: "#E40521", base_version: 0 });
  await put(`/v1/stops/${station!}`, { name: "Teststad Station", municipality: null, base_version: 0 });
  await put(`/v1/stops/${market!}`, { name: "Teststad Markt", municipality: null, base_version: 0 });
  await put(`/v1/stops/${church!}`, { name: "Kerk", municipality: "Voorbeeldgem", base_version: 0 });
  await put(`/v1/routes/${route!}`, { line_id: bus, stop_ids: [station, market, church], base_version: 0 });
  await put(`/v1/segments/${station!}/${market!}`, { distance_m: 1200, duration_s: 180, base_version: 0 });
  await put(`/v1/segments/${market!}/${church!}`, { distance_m: null, duration_s: 240, base_version: 0 });
  const ride = (values: object) => ({
    service_date: "2026-12-02",
    line_id: bus,
    route_id: null,
    from_stop_id: station,
    to_stop_id: market,
    planned_departure: "07:42",
    planned_arrival: "07:51",
    departure_delay_min: null,
    arrival_delay_min: null,
    distance_m: 2100,
    detour: false,
    vehicle_number: null,
    wallet_item_id: null,
    note: null,
    base_version: 0,
    ...values,
  });
  const rides = { morning: randomUUID(), loose: randomUUID(), evening: randomUUID() };
  const morning = await put(`/v1/rides/${rides.morning}`, ride({ route_id: route, to_stop_id: church, note: "Vol", vehicle_number: "4321" }));
  await put(`/v1/rides/${rides.loose}`, ride({ line_id: tram, from_stop_id: church, to_stop_id: station, planned_departure: null, planned_arrival: null, detour: true }));
  await put(`/v1/rides/${rides.evening}`, ride({ service_date: "2026-12-03", from_stop_id: market, to_stop_id: station, planned_departure: "17:05" }));
  return { bus, tram, station, market, church, route, rides, morningVersion: morning.version };
}

// A file without its ids: what it holds, whatever ids the account gave it.
function withoutIds(file: ExportFile) {
  const names = new Map<string, string>();
  for (const line of file.lines) names.set(line.id, `line ${line.public_number} ${line.mode}`);
  for (const stop of file.stops) names.set(stop.id, `stop ${stop.name}`);
  for (const route of file.routes) names.set(route.id, `route ${route.stop_ids.map((id) => names.get(id)).join(" ")}`);
  const name = (id: string | null) => (id === null ? null : (names.get(id) ?? "unknown"));
  return {
    lines: file.lines.map(({ public_number, mode, color }) => ({ public_number, mode, color })),
    stops: file.stops.map(({ name, municipality }) => ({ name, municipality })),
    routes: file.routes.map((route) => ({ line: name(route.line_id), stops: route.stop_ids.map(name) })),
    segments: file.segments
      .map((segment) => ({ ...segment, stop_a_id: 0, stop_b_id: 0, pair: [name(segment.stop_a_id), name(segment.stop_b_id)].sort().join(" ") }))
      .sort((x, y) => x.pair.localeCompare(y.pair)),
    rides: file.rides.map((ride) => ({
      ...ride,
      id: 0,
      line_id: name(ride.line_id),
      route_id: name(ride.route_id),
      from_stop_id: name(ride.from_stop_id),
      to_stop_id: name(ride.to_stop_id),
    })),
  };
}

describe("the export", () => {
  it("gives the account's lines, stops, routes, segments, colours and rides, with their notes, in this version of the format", async () => {
    const t = await world.turfer();
    const made = await filled(t);
    const file = await exported(t);

    expect(file).toMatchObject({ format: "turfer", version: exportVersion });
    expect(readExport(file).ok).toBe(true);
    expect(file.lines.map((line) => [line.public_number, line.color])).toEqual([
      ["3", "#E40521"],
      ["70a", null],
    ]);
    expect(file.stops).toHaveLength(3);
    expect(file.routes).toEqual([{ id: made.route, line_id: made.bus, stop_ids: [made.station, made.market, made.church] }]);
    expect(file.segments).toHaveLength(2);
    expect(file.rides.map((ride) => ride.id)).toEqual([made.rides.morning, made.rides.loose, made.rides.evening]);
    expect(file.rides[0]).toMatchObject({ note: "Vol", vehicle_number: "4321", route_id: made.route, distance_source: "manual" });
  });

  it("answers internal_error, and logs why, for an account with a ride on a line of the catalogue: the format cannot hold it yet", async () => {
    const t = await world.turfer();
    const made = await filled(t);
    const ride = {
      service_date: "2026-12-04",
      line_id: world.line,
      route_id: null,
      from_stop_id: made.station,
      to_stop_id: made.market,
      planned_departure: "08:00",
      planned_arrival: null,
      departure_delay_min: null,
      arrival_delay_min: null,
      distance_m: null,
      detour: false,
      vehicle_number: null,
      wallet_item_id: null,
      note: null,
      base_version: 0,
    };
    ok(await t.call("PUT", `/v1/rides/${randomUUID()}`, ride));

    expect(codeOf(await t.call("GET", "/v1/export"))).toEqual([500, "internal_error"]);
    expect(world.logLines.join("\n")).toContain("The export format cannot hold");
  });
});

describe("an import", () => {
  it("brings an export into another account: the same lines, stops, routes, segments and rides, under ids of their own", async () => {
    const a = await world.turfer();
    const b = await world.turfer();
    await filled(a);
    const file = await exported(a);
    const result = ok<ImportResult>(await imported(b, file));
    const copy = await exported(b);

    expect(result.counts.rides).toMatchObject({ added: 3, present: 0 });
    expect(withoutIds(copy)).toEqual(withoutIds(file));
    expect(copy.rides.map((ride) => ride.id)).not.toContain(file.rides[0]!.id);
  });

  it("adds nothing when the same file comes again", async () => {
    const a = await world.turfer();
    const b = await world.turfer();
    await filled(a);
    const file = await exported(a);
    ok(await imported(b, file));
    const cursor = await cursorOf(b);
    const again = ok<ImportResult>(await imported(b, file));

    expect(await cursorOf(b)).toBe(cursor);
    expect(again.counts.rides).toMatchObject({ added: 0, present: 3 });
    expect(again.counts.lines).toEqual({ added: 0, present: 2, unclear: 0 });
  });

  it("changes nothing when an account imports its own export", async () => {
    const t = await world.turfer();
    await filled(t);
    const file = await exported(t);
    const cursor = await cursorOf(t);

    expect(ok<ImportResult>(await imported(t, file)).counts.rides).toMatchObject({ added: 0, present: 3 });
    expect(await cursorOf(t)).toBe(cursor);
  });

  it("is told beforehand by the preview, which writes nothing", async () => {
    const a = await world.turfer();
    const b = await world.turfer();
    await filled(a);
    const file = await exported(a);
    const cursor = await cursorOf(b);
    const told = ok<ImportResult>(await preview(b, file));

    expect(await cursorOf(b)).toBe(cursor);
    expect(ok<ImportResult>(await imported(b, file))).toEqual(told);
  });

  it("asks which ride to keep at a departure the account has, and keeps the file's only on the version the Turfer saw", async () => {
    const t = await world.turfer();
    const made = await filled(t);
    const file = await exported(t);
    const other = { ...file, rides: file.rides.map((ride) => (ride.id === made.rides.morning ? { ...ride, id: randomUUID(), note: "Uit het bestand" } : ride)) };
    const told = ok<ImportResult>(await preview(t, other));
    const conflict = { ride_id: made.rides.morning, version: made.morningVersion };

    expect(told.conflicts).toEqual([{ ...conflict, file_ride_id: other.rides[0]!.id, without_route: false, without_product: false, account: { line_id: made.bus, from_stop_id: made.station, to_stop_id: made.church, route_id: made.route } }]);
    expect(told.counts.rides).toMatchObject({ kept: 1, replaced: 0 });

    // A choice on another version than the preview showed, as after a change
    // on another device: a conflict, and nothing written.
    const cursor = await cursorOf(t);
    expect(codeOf(await imported(t, other, [{ ...conflict, version: conflict.version - 1 }]))).toEqual([409, "version_conflict"]);
    expect(await cursorOf(t)).toBe(cursor);

    const replaced = ok<ImportResult>(await imported(t, other, [conflict]));
    const after = await exported(t);

    expect(replaced.counts.rides).toMatchObject({ replaced: 1, kept: 0 });
    expect(after.rides.find((ride) => ride.id === made.rides.morning)!.note).toBe("Uit het bestand");
  });

  it("writes all or nothing: a write the server refuses halfway leaves the account as it was", async () => {
    const a = await world.turfer();
    const b = await world.turfer();
    await filled(a);
    const file = await exported(a);
    // A rule the plan does not know, for this test only: the last ride breaks it.
    const last = { ...file, rides: file.rides.map((ride, n) => (n === file.rides.length - 1 ? { ...ride, vehicle_number: "Weigeren" } : ride)) };
    await world.env.owner.query("alter table app.ride add constraint import_test_refusal check (vehicle_number is distinct from 'Weigeren') not valid");
    try {
      const cursor = await cursorOf(b);
      expect(codeOf(await imported(b, last))).toEqual([500, "internal_error"]);
      expect(await cursorOf(b)).toBe(cursor);
      expect((await exported(b)).lines).toEqual([]);
    } finally {
      await world.env.owner.query("alter table app.ride drop constraint import_test_refusal");
    }
  });

  it("refuses a file that is no export of Turfer or is damaged, and one of a newer Turfer, and writes nothing", async () => {
    const t = await world.turfer();
    await filled(t);
    const file = await exported(t);
    const cursor = await cursorOf(t);

    for (const [name, value] of [
      ["another app's backup", { app: "another-app", v: 2, rides: [] }],
      ["no JSON object", "a text"],
      ["a damaged file", { ...file, rides: [{ ...file.rides[0]!, line_id: randomUUID() }] }],
    ] as const) {
      expect(codeOf(await preview(t, value)), name).toEqual([400, "import_file_invalid"]);
      expect(codeOf(await imported(t, value)), name).toEqual([400, "import_file_invalid"]);
    }
    expect(codeOf(await imported(t, { ...file, version: exportVersion + 1 }))).toEqual([400, "import_version_unsupported"]);
    expect(codeOf(await t.call("POST", "/v1/import", { file, keep_file: [{ ride_id: "not-an-id", version: 1 }] }))).toEqual([400, "validation_failed"]);
    // A body without a file is no request of an import at all.
    expect(codeOf(await t.call("POST", "/v1/import", { keep_file: [] }))).toEqual([400, "validation_failed"]);
    expect(await cursorOf(t)).toBe(cursor);
  });

  it("refuses the whole import when it would pass a limit of the account, and writes nothing", async () => {
    const a = await world.turfer();
    const b = await world.turfer();
    await filled(a);
    const file = await exported(a);
    await world.env.owner.query("insert into app.setting (key, value) values ('own_lines', '1'::jsonb)");
    try {
      const cursor = await cursorOf(b);
      expect(codeOf(await preview(b, file))).toEqual([409, "line_limit_reached"]);
      expect(codeOf(await imported(b, file))).toEqual([409, "line_limit_reached"]);
      expect(await cursorOf(b)).toBe(cursor);
    } finally {
      await world.env.owner.query("delete from app.setting where key = 'own_lines'");
    }
  });

  it("takes a file of more than a megabyte, and refuses one of more than five", async () => {
    const t = await world.turfer();
    const made = await filled(t);
    const file = await exported(t);
    // Rides of 2025, before the first day of Turfer: read, counted, never written.
    const old = Array.from({ length: 3000 }, (_, n) => ({
      ...file.rides[2]!,
      id: randomUUID(),
      service_date: `2025-${String(1 + (n % 12)).padStart(2, "0")}-${String(1 + Math.floor(n / 12) % 28).padStart(2, "0")}`,
      planned_departure: `${String(Math.floor(n / 336) % 24).padStart(2, "0")}:${String(Math.floor(n / 12 / 28) % 60).padStart(2, "0")}`,
      note: "Een rit uit een oud bestand",
    }));
    const big = { ...file, rides: [...file.rides, ...old] };
    expect(JSON.stringify({ file: big, keep_file: [] }).length).toBeGreaterThan(1024 * 1024);

    const result = ok<ImportResult>(await imported(t, big));
    expect(result.counts.rides).toMatchObject({ present: 3, before_first_day: 3000 });
    expect(ok<ImportResult>(await preview(t, big)).counts.rides).toMatchObject({ before_first_day: 3000 });

    const huge = { ...file, rides: [...file.rides, ...Array.from({ length: 6 }, () => old).flat()] };
    expect(JSON.stringify({ file: huge, keep_file: [] }).length).toBeGreaterThan(5 * 1024 * 1024);
    expect(codeOf(await imported(t, huge))).toEqual([413, "payload_too_large"]);
    expect(codeOf(await preview(t, huge))).toEqual([413, "payload_too_large"]);
    expect(made.rides.morning).toBeTruthy();
  });
});

describe("an import, beside the rest of the server", () => {
  it("keeps one copy when the same file comes twice at once: the second waits for the first", async () => {
    const a = await world.turfer();
    const b = await world.turfer();
    await filled(a);
    const file = await exported(a);
    const [first, second] = await Promise.all([imported(b, file), imported(b, file)]);
    const counts = [ok<ImportResult>(first), ok<ImportResult>(second)].map((result) => result.counts.rides.added).sort();

    expect(counts).toEqual([0, 3]);
    expect(withoutIds(await exported(b))).toEqual(withoutIds(file));
  });

  it("reads the rows the account wiped: the export leaves them out, and an import brings a wiped segment and colour back", async () => {
    const t = await world.turfer();
    const made = await filled(t);
    const file = await exported(t);
    const changes = ok<{ segments: { stop_a_id: string; stop_b_id: string; version: number }[]; line_colors: { version: number }[]; routes: { version: number }[] }>(
      await t.call("GET", "/v1/changes?since=0"),
    );
    const segment = changes.segments[0]!;
    ok(await t.call("DELETE", `/v1/segments/${segment.stop_a_id}/${segment.stop_b_id}?base_version=${String(segment.version)}`));
    ok(await t.call("DELETE", `/v1/line-colors/${made.bus!}?base_version=${String(changes.line_colors[0]!.version)}`));
    ok(await t.call("DELETE", `/v1/routes/${made.route!}?base_version=${String(changes.routes[0]!.version)}`));
    const wiped = await exported(t);

    expect(wiped.routes).toEqual([]);
    expect(wiped.segments).toHaveLength(1);
    expect(wiped.lines.find((line) => line.id === made.bus)!.color).toBeNull();
    expect(wiped.rides.find((ride) => ride.id === made.rides.morning)!.route_id).toBeNull();

    const back = ok<ImportResult>(await imported(t, file));
    expect(back.counts).toMatchObject({ line_colors: { added: 1 }, segments: { added: 1, present: 1 }, routes: { added: 1 } });
    const after = await exported(t);
    expect(after.segments).toHaveLength(2);
    expect(after.lines.find((line) => line.id === made.bus)!.color).toBe("#E40521");
  });

  it("takes an account over a limit the admin lowered: a file of what it has, and a ride, comes in", async () => {
    const a = await world.turfer();
    const b = await world.turfer();
    await filled(a);
    const file = await exported(a);
    ok(await imported(b, { ...file, rides: [] }));
    await world.env.owner.query("insert into app.setting (key, value) values ('own_lines', '0'::jsonb), ('own_stops', '0'::jsonb)");
    try {
      expect(ok<ImportResult>(await imported(b, file)).counts.rides).toMatchObject({ added: 3 });
    } finally {
      await world.env.owner.query("delete from app.setting where key in ('own_lines', 'own_stops')");
    }
  });

  it("brings both files of version 1 in through the real server, the one with every value at its limit too", async () => {
    const t = await world.turfer();
    const read = (name: string) => JSON.parse(readFileSync(new URL(`../core/${name}`, import.meta.url), "utf8")) as ExportFile;
    const ordinary = ok<ImportResult>(await imported(t, read("export-v1.json")));
    expect(ordinary.counts.rides).toMatchObject({ added: 3, before_first_day: 1 });

    const other = await world.turfer();
    clock.set("2027-03-01T10:00:00Z");
    await world.env.owner.query("insert into app.setting (key, value) values ('stops_per_route', '200'::jsonb)");
    try {
      const limits = ok<ImportResult>(await imported(other, read("export-v1-limits.json")));
      expect(limits.counts.rides).toMatchObject({ added: 3 });
      expect(limits.counts.routes).toMatchObject({ added: 1 });
      const file = await exported(other);
      expect(file.routes[0]!.stop_ids).toHaveLength(200);
      expect(file.rides.map((ride) => ride.note)).toContain(read("export-v1-limits.json").rides[0]!.note);
    } finally {
      clock.set("2026-12-20T10:00:00Z");
      await world.env.owner.query("delete from app.setting where key = 'stops_per_route'");
    }
  });

  it("lets the export and the preview wait for an import that is writing, and then see all of it", async () => {
    const a = await world.turfer();
    const b = await world.turfer();
    await filled(a);
    const file = await exported(a);
    // Rides enough for the import to take a while.
    // From 4 December: the file's own rides are on the 2nd and the 3rd.
    const days = Array.from({ length: 16 }, (_, n) => `2026-12-${String(n + 4).padStart(2, "0")}`);
    const many = days.flatMap((day) =>
      Array.from({ length: 9 }, (_, n) => ({ ...file.rides[2]!, id: randomUUID(), service_date: day, planned_departure: `${String(6 + n).padStart(2, "0")}:30`, note: "Lang" })),
    );
    const writing = imported(b, { ...file, rides: [...file.rides, ...many] });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const [seen, told] = await Promise.all([exported(b), preview(b, file)]);

    expect(ok<ImportResult>(await writing).counts.rides.added).toBe(many.length + 3);
    expect(seen.rides).toHaveLength(many.length + 3);
    expect(ok<ImportResult>(told).counts.rides).toMatchObject({ added: 0, present: 3 });
  });

  it("refuses a body that nests deeper than any export, before it is read", async () => {
    const t = await world.turfer();
    const deep = `{"file":${"[".repeat(200)}${"]".repeat(200)},"keep_file":[]}`;
    const answer = await t.app.inject({ method: "POST", url: "/v1/import", headers: { ...t.headers(), "content-type": "application/json" }, payload: deep });
    const anonymous = await t.app.inject({ method: "POST", url: "/v1/import/preview", headers: { origin, "content-type": "application/json" }, payload: deep });

    expect(codeOf(answer)).toEqual([400, "bad_request"]);
    expect(codeOf(anonymous)).toEqual([400, "bad_request"]);
    // Brackets inside a text count for nothing.
    const quoted = JSON.stringify({ file: { app: "[".repeat(200) }, keep_file: [] });
    const inText = await t.app.inject({ method: "POST", url: "/v1/import", headers: { ...t.headers(), "content-type": "application/json" }, payload: quoted });
    expect(codeOf(inText)).toEqual([400, "import_file_invalid"]);
  });

  it("refuses more choices than any preview lists, and a great many broken ones, never with 500", async () => {
    const t = await world.turfer();
    const choice = { ride_id: randomUUID(), version: 1 };
    const tooMany = { file: {}, keep_file: Array.from({ length: 10_001 }, () => choice) };
    const broken = { file: {}, keep_file: Array.from({ length: 70_000 }, () => ({})) };

    expect(codeOf(await t.call("POST", "/v1/import/preview", tooMany))).toEqual([400, "validation_failed"]);
    const anonymous = await t.app.inject({ method: "POST", url: "/v1/import", headers: { origin }, payload: broken });
    expect(codeOf(anonymous)).toEqual([400, "validation_failed"]);
    // An answer names at most 100 fields, never one larger than the request.
    const many = await t.call("POST", "/v1/import", { file: {}, keep_file: Array.from({ length: 10_000 }, () => ({})) });
    expect(codeOf(many)).toEqual([400, "validation_failed"]);
    expect(many.json<{ fields: unknown[] }>().fields).toHaveLength(100);
  });
});

describe("another user", () => {
  async function owned() {
    const a = await world.turfer();
    const b = await world.turfer();
    const made = await filled(a);
    const file = await exported(a);
    const users = { app: a.app, owner: { headers: a.headers() }, other: { headers: b.headers() } };
    return { users, made, file };
  }
  const readAll = { method: "GET", url: "/v1/changes?since=0" } as const;

  idorSuite("getExport", async () => {
    const { users, made } = await owned();
    return { ...users, request: { method: "GET", url: "/v1/export" }, ownerMarks: [made.rides.morning, made.station!, "Teststad Station"] } satisfies IdorSetup;
  });
  // The other user imports the owner's own file into their own account: the
  // owner's rows stay as they were, and the answer holds none of them.
  idorSuite("previewImport", async () => {
    const { users, made, file } = await owned();
    const payload = { file, keep_file: [] };
    return { ...users, request: { method: "POST", url: "/v1/import/preview", payload }, read: readAll, ownerMarks: [made.rides.morning] } satisfies IdorSetup;
  });
  idorSuite("postImport", async () => {
    const { users, made, file } = await owned();
    const payload = { file, keep_file: [] };
    return { ...users, request: { method: "POST", url: "/v1/import", payload }, read: readAll, ownerMarks: [made.rides.morning] } satisfies IdorSetup;
  });

  it("cannot replace a ride of the owner: a choice for it is no conflict of the other's, and the ride stays", async () => {
    const a = await world.turfer();
    const b = await world.turfer();
    const made = await filled(a);
    const file = await exported(a);
    const before = await exported(a);

    expect(codeOf(await imported(b, file, [{ ride_id: made.rides.morning, version: made.morningVersion }]))).toEqual([409, "version_conflict"]);
    expect(await exported(a)).toEqual(before);
  });
});

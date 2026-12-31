// Export and import through the API (step 3.8): GET /v1/export gives the
// account's own data in the format of packages/core, POST /v1/import/preview
// says what an import would do without writing, and POST /v1/import writes
// it in one transaction. On a real Postgres, with two invented Turfers.
// All data is made up.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { type AddressInfo, connect } from "node:net";
import { PassThrough } from "node:stream";
import { type ExportFile, type ImportPreview, type ImportResult, type Ride, exportVersion, readExport, rideWriteFields } from "@turfer/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importBodyLimit } from "../../apps/server/src/api/openapi.ts";
import type { App } from "../../apps/server/src/app.ts";
import { TestClock } from "../../apps/server/src/clock.ts";
import { type IdorSetup, idorSuite } from "../http/idor.ts";
import { origin } from "./google.ts";
import { type Method, type Turfer, type Turfers, codeOf, startTurfers } from "./turfers.ts";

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
// An import that replaces a ride names the cursor of the account it saw.
const imported = async (t: Turfer, file: unknown, keep_file: unknown[] = []) =>
  t.call("POST", "/v1/import", keep_file.length === 0 ? { file, keep_file } : { file, keep_file, base_cursor: await cursorOf(t) });

// An account of one's own: two lines, one with a colour, three stops, a
// route with its two segments, and three rides, one with a note.
async function filled(t: Turfer, note = "Vol") {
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
  const morning = await put(`/v1/rides/${rides.morning}`, ride({ route_id: route, to_stop_id: church, note, vehicle_number: "4321" }));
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
    const told = ok<ImportPreview>(await preview(b, file));

    expect(await cursorOf(b)).toBe(cursor);
    // The preview also names the account it looked at.
    expect(told.cursor).toBe(cursor);
    expect(ok<ImportResult>(await imported(b, file))).toEqual({ counts: told.counts, conflicts: told.conflicts });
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

  // What an import writes is what its preview showed (review 3.8b). The
  // import made its plan anew, and for a choice looked only at the version
  // of the ride: a route that lost a stop on another device in between made
  // it write the file's ride without the route the preview showed it with.
  // The preview now names the cursor of the account it looked at, and an
  // import on that cursor is refused once the account changed since.
  it("refuses an import when the account changed since its preview, and writes nothing", async () => {
    const t = await world.turfer();
    const made = await filled(t);
    const file = await exported(t);
    const other = { ...file, rides: file.rides.map((ride) => (ride.id === made.rides.morning ? { ...ride, id: randomUUID(), note: "Uit het bestand" } : ride)) };
    const told = ok<ImportPreview>(await preview(t, other));
    const conflict = { ride_id: made.rides.morning, version: made.morningVersion };
    expect(told.conflicts).toMatchObject([{ ...conflict, without_route: false }]);
    expect(told.cursor).toBe(await cursorOf(t));

    // Another device takes the stop where the ride ends out of the route.
    const route = ok<{ routes: { id: string; version: number }[] }>(await t.call("GET", "/v1/changes?since=0")).routes.find((known) => known.id === made.route)!;
    ok(await t.call("PUT", `/v1/routes/${made.route!}`, { line_id: made.bus, stop_ids: [made.station, made.market], base_version: route.version }));
    const cursor = await cursorOf(t);
    const before = await exported(t);

    const refused = await t.call("POST", "/v1/import", { file: other, keep_file: [conflict], base_cursor: told.cursor });
    expect(codeOf(refused)).toEqual([409, "version_conflict"]);
    expect(await cursorOf(t)).toBe(cursor);
    expect(await exported(t)).toEqual(before);

    // The preview of now says what the import does now, and that import is
    // taken: the Turfer chose it knowing that the ride loses its route.
    const again = ok<ImportPreview>(await preview(t, other));
    expect(again.conflicts).toMatchObject([{ ...conflict, without_route: true }]);
    expect(again.cursor).toBe(cursor);
    const written = ok<ImportResult>(await t.call("POST", "/v1/import", { file: other, keep_file: [conflict], base_cursor: again.cursor }));
    expect(written.counts).toMatchObject({ rides: { replaced: 1 }, rides_without_route: 1 });
    expect((await exported(t)).rides.find((ride) => ride.id === made.rides.morning)).toMatchObject({ note: "Uit het bestand", route_id: null });
  });

  // A choice replaces a ride of the account: that import names the account
  // it saw, always. One that only adds may leave it out, and then runs on
  // what the account has now.
  it("takes no choice without the cursor of its preview, and an import that only adds also without one", async () => {
    const t = await world.turfer();
    const made = await filled(t);
    const file = await exported(t);
    const other = { ...file, rides: file.rides.map((ride) => (ride.id === made.rides.morning ? { ...ride, id: randomUUID(), note: "Uit het bestand" } : ride)) };
    const conflict = { ride_id: made.rides.morning, version: made.morningVersion };
    const cursor = await cursorOf(t);

    const without = await t.call("POST", "/v1/import", { file: other, keep_file: [conflict] });
    expect(codeOf(without)).toEqual([400, "validation_failed"]);
    expect(without.json<{ fields: { path: string }[] }>().fields.map((field) => field.path)).toEqual(["base_cursor"]);
    for (const base_cursor of [-1, 1.5, "7"]) {
      expect(codeOf(await t.call("POST", "/v1/import", { file: other, keep_file: [], base_cursor })), String(base_cursor)).toEqual([400, "validation_failed"]);
    }
    // An old cursor refuses an import that only adds as well.
    expect(codeOf(await t.call("POST", "/v1/import", { file, keep_file: [], base_cursor: cursor - 1 }))).toEqual([409, "version_conflict"]);
    expect(await cursorOf(t)).toBe(cursor);

    expect(ok<ImportResult>(await t.call("POST", "/v1/import", { file, keep_file: [] })).counts.rides).toMatchObject({ added: 0, present: 3 });
    expect(ok<ImportResult>(await t.call("POST", "/v1/import", { file, keep_file: [], base_cursor: cursor })).counts.rides).toMatchObject({ added: 0, present: 3 });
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

  // A backup of a few years must go back in: 15 MiB holds some 30,000 rides.
  // More than that is refused, because reading, checking and planning a file
  // takes memory the server does not have (see importBodyLimit).
  it("takes a file of more than five megabytes, and refuses one of more than fifteen", async () => {
    const t = await world.turfer();
    const made = await filled(t);
    const file = await exported(t);
    // Rides of 2025, before the first day of Turfer: read, counted, never written.
    const old = (count: number) =>
      Array.from({ length: count }, (_, n) => ({
        ...file.rides[2]!,
        id: randomUUID(),
        service_date: `2025-${String(1 + (n % 12)).padStart(2, "0")}-${String(1 + Math.floor(n / 12) % 28).padStart(2, "0")}`,
        planned_departure: `${String(Math.floor(n / 336) % 24).padStart(2, "0")}:${String(Math.floor(n / 12 / 28) % 60).padStart(2, "0")}`,
        note: "Een rit uit een oud bestand",
      }));
    const sizeOf = (rides: unknown[]) => JSON.stringify({ file: { ...file, rides }, keep_file: [] }).length;
    const big = { ...file, rides: [...file.rides, ...old(18_000)] };
    expect(sizeOf(big.rides)).toBeGreaterThan(5 * 1024 * 1024);
    expect(sizeOf(big.rides)).toBeLessThan(15 * 1024 * 1024);

    const result = ok<ImportResult>(await imported(t, big));
    expect(result.counts.rides).toMatchObject({ present: 3, before_first_day: 18_000 });
    expect(ok<ImportResult>(await preview(t, big)).counts.rides).toMatchObject({ before_first_day: 18_000 });

    // Just over the limit: a limit that was raised further would let it in.
    const huge = { ...file, rides: [...file.rides, ...old(31_500)] };
    expect(sizeOf(huge.rides)).toBeGreaterThan(15 * 1024 * 1024);
    expect(sizeOf(huge.rides)).toBeLessThan(17 * 1024 * 1024);
    expect(codeOf(await imported(t, huge))).toEqual([413, "payload_too_large"]);
    expect(codeOf(await preview(t, huge))).toEqual([413, "payload_too_large"]);
    expect(made.rides.morning).toBeTruthy();
  });
});

describe("an import, beside the rest of the server", () => {
  // An account has one place for a large body ("the turn of an import",
  // below): the second, while the first is on its way, is told to try again
  // later; one that comes once the first is through adds nothing.
  it("keeps one copy when the same file comes twice at once", async () => {
    const a = await world.turfer();
    const b = await world.turfer();
    await filled(a);
    const file = await exported(a);
    const answers = await Promise.all([imported(b, file), imported(b, file)]);
    const refused = answers.filter((answer) => answer.statusCode !== 200);
    const added = answers.filter((answer) => answer.statusCode === 200).map((answer) => ok<ImportResult>(answer).counts.rides.added);

    expect(refused.map(codeOf)).toEqual(refused.length === 0 ? [] : [[503, "server_busy"]]);
    expect(added.sort()).toEqual(refused.length === 0 ? [0, 3] : [3]);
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

  // Review of phase 3: the API refuses control characters and marks that
  // turn text. A file of an older Turfer may hold them: it comes in, without
  // them, and the preview shows what the import writes.
  it("brings a file in without the control characters it holds, and refuses one whose line has nothing else", async () => {
    const t = await world.turfer();
    const read = () => JSON.parse(readFileSync(new URL("../core/export-v1.json", import.meta.url), "utf8")) as ExportFile;
    const file = read();
    file.stops[0]!.name = `${file.stops[0]!.name}\u202e`;
    file.lines[0]!.public_number = `\u202e${file.lines[0]!.public_number}`;
    ok<ImportResult>(await imported(t, file));

    const names = (await exported(t)).stops.map((stop) => stop.name);
    expect(names).toContain(read().stops[0]!.name);
    expect(JSON.stringify(await exported(t))).not.toMatch(/\u202e|\\u202e/i);
    const damaged = read();
    damaged.lines[0]!.public_number = "\u0007";
    expect(codeOf(await preview(t, damaged))).toEqual([400, "import_file_invalid"]);
    expect(codeOf(await imported(t, damaged))).toEqual([400, "import_file_invalid"]);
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

  // A preview of the same account meanwhile finds no room: an account has one
  // place for a large body ("the turn of an import", below). Once the import
  // is through, a preview sees all of it too.
  it("lets the export wait for an import that is writing, and then see all of it", async () => {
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
    const seen = await exported(b);

    expect(ok<ImportResult>(await writing).counts.rides.added).toBe(many.length + 3);
    expect(seen.rides).toHaveLength(many.length + 3);
    expect(ok<ImportResult>(await preview(b, file)).counts.rides).toMatchObject({ added: 0, present: 3 });
  });

  it("refuses a body that nests deeper than any export, before it is read, and one without a session before anything", async () => {
    const t = await world.turfer();
    const deep = `{"file":${"[".repeat(200)}${"]".repeat(200)},"keep_file":[]}`;
    const answer = await t.app.inject({ method: "POST", url: "/v1/import", headers: { ...t.headers(), "content-type": "application/json" }, payload: deep });
    const anonymous = await t.app.inject({ method: "POST", url: "/v1/import/preview", headers: { origin, "content-type": "application/json" }, payload: deep });

    expect(codeOf(answer)).toEqual([400, "bad_request"]);
    expect(codeOf(anonymous)).toEqual([401, "unauthenticated"]);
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
    // Without a session the input is not checked: only the session is.
    const anonymous = await t.app.inject({ method: "POST", url: "/v1/import", headers: { origin }, payload: broken });
    expect(codeOf(anonymous)).toEqual([401, "unauthenticated"]);
    expect(anonymous.json()).toEqual({ code: "unauthenticated" });
    // An answer names at most 100 fields, never one larger than the request.
    const many = await t.call("POST", "/v1/import", { file: {}, keep_file: Array.from({ length: 10_000 }, () => ({})) });
    expect(codeOf(many)).toEqual([400, "validation_failed"]);
    expect(many.json<{ fields: unknown[] }>().fields).toHaveLength(100);
  });
});

// A note from one environment to another. Each environment seals notes with
// a key of its own (NOTE_KEYS), so the export opens a note and the import
// seals it again with the key of the environment it comes into; a copy of
// the database could not. Two apps on the one database stand in for staging
// and production, each with only its own key, as on the real servers. A
// change here would lose a Turfer's notes on the way, or bring them in
// unreadable.
// The server reads one import at a time. Found in a review of the whole
// code: a visitor without an account who began an import and sent it one
// byte at a time held that turn until the time of its request ran out, and
// every import of a Turfer waited behind it, or ran out of time itself. An
// import now asks for its session before it waits (http/limits.ts).
describe("the turn of an import", () => {
  it("is never held by a visitor without a session: the answer is 401 before the body arrives, and a Turfer's import goes on", async () => {
    const t = await world.turfer();
    const app = world.appWith();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;
    const socket = connect(port, "127.0.0.1", () =>
      socket.write(`POST /v1/import HTTP/1.1\r\nHost: x\r\nOrigin: ${origin}\r\nContent-Type: application/json\r\nContent-Length: 100000\r\n\r\n{"f`),
    );
    socket.on("error", () => undefined);
    const trickle = setInterval(() => socket.writable && socket.write(" "), 50);
    try {
      const answer = await new Promise<string>((resolve) => {
        socket.once("data", (chunk: Buffer) => resolve(chunk.toString()));
        setTimeout(() => resolve("no answer while the body was still on its way"), 3_000);
      });
      expect(answer).toMatch(/^HTTP\/1\.1 401 /);

      const started = Date.now();
      const preview = await app.inject({ method: "POST", url: "/v1/import/preview", headers: t.headers(), payload: { file: await exported(t), keep_file: [] } });
      expect(preview.statusCode, preview.body).toBe(200);
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      clearInterval(trickle);
      socket.destroy();
    }
  });

  it("asks for the session before it reads the body, also one that would be refused for its values", async () => {
    const response = await world.appWith().inject({
      method: "POST",
      url: "/v1/import/preview",
      headers: { origin, "content-type": "application/json" },
      // More values than an import may hold: counted first, it was 400.
      payload: `{"keep_file":[],"file":[${Array.from({ length: Math.ceil(importBodyLimit.values / 2) + 10 }, () => "{}").join(",")}]}`,
    });

    expect(codeOf(response)).toEqual([401, "unauthenticated"]);
  });

  it("gives an account one place: a second import while its first is read is refused with server_busy, Retry-After and the headers of every answer", async () => {
    const t = await world.turfer();
    const other = await world.turfer();
    // The first import arrives slowly: it holds the turn while it does.
    const slow = new PassThrough();
    slow.write(`{"keep_file":[],"file":`);
    const first = t.app.inject({ method: "POST", url: "/v1/import/preview", headers: { ...t.headers(), "content-type": "application/json" }, payload: slow });
    await new Promise((resolve) => setTimeout(resolve, 200));
    try {
      const second = await t.call("POST", "/v1/import/preview", { file: await exported(t), keep_file: [] });

      expect(codeOf(second)).toEqual([503, "server_busy"]);
      expect(second.headers["retry-after"]).toBe("60");
      expect(second.headers["cache-control"]).toBe("no-store");
      expect(second.headers["x-content-type-options"]).toBe("nosniff");
      expect(second.headers["content-security-policy"]).toBeDefined();
      // Another account waits for the turn instead, and gets it once the
      // first is through.
      const waiting = other.call("POST", "/v1/import/preview", { file: await exported(other), keep_file: [] });
      slow.end(`${JSON.stringify(await exported(t))}}`);
      expect((await first).statusCode).toBe(200);
      expect((await waiting).statusCode).toBe(200);
      // And the first account has its place back.
      expect((await t.call("POST", "/v1/import/preview", { file: await exported(t), keep_file: [] })).statusCode).toBe(200);
    } finally {
      slow.destroy();
    }
  });
});

// Found by CodeRabbit (Change Stack): the session asked before the turn was
// all an import asked, so a session that ended while the file came in, by
// signing out or by its hard limit, still wrote it. The route asks again
// once the body is read, as every other route does.
describe("an import whose session ends while its file comes in", () => {
  it("writes nothing, and is answered as having no session", async () => {
    const a = await world.turfer();
    const t = await world.turfer();
    await filled(a);
    const file = await exported(a);
    const slow = new PassThrough();
    slow.write(`{"keep_file":[],"file":`);
    const importing = t.app.inject({ method: "POST", url: "/v1/import", headers: { ...t.headers(), "content-type": "application/json" }, payload: slow });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await world.env.owner.query(`delete from auth.session where "userId" in (select id from auth."user" where "profileId" = $1)`, [t.profileId]);
    slow.end(`${JSON.stringify(file)}}`);

    expect(codeOf(await importing)).toEqual([401, "unauthenticated"]);
    const { rows } = await world.env.owner.query<{ n: string }>("select count(*) as n from app.ride where profile_id = $1", [t.profileId]);
    expect(rows[0]?.n).toBe("0");
  });
});

describe("a note, from one environment to another", () => {
  // The other environment's key, made up; this one has the key of the test
  // configuration, version 1.
  const otherKey = "invented-production-note-key-0123456789abcdef";
  // A key that replaced it there too early, made up as well.
  const lostKey = "invented-replacing-note-key-0123456789abcdefg";
  let production: App;

  beforeAll(() => {
    production = world.appWith({ GOOGLE_ALLOWED_SUB: "200000000000000000000", NOTE_KEYS: `2:${otherKey}` });
  });

  const via = (app: App, t: Turfer, method: Method, url: string, payload?: object) =>
    app.inject({ method, url, headers: t.headers(), ...(payload === undefined ? {} : { payload }) });
  const exportedThere = async (t: Turfer) => ok<ExportFile>(await via(production, t, "GET", "/v1/export"));
  // The note as the database holds it, never as the API gives it.
  const stored = async (id: string) =>
    (await world.env.owner.query<{ note: string | null }>("select note from app.ride where id = $1", [id])).rows[0]?.note;

  it("opens the note in the export, and seals it again with the key of the environment it comes into", async () => {
    const here = await world.turfer();
    const there = await world.turfer();
    const made = await filled(here, "Ruit stond open in tram");
    expect(await stored(made.rides.morning)).toMatch(/^\$ba\$1\$/);

    const file = await exported(here);
    expect(file.rides.find((ride) => ride.id === made.rides.morning)).toMatchObject({ note: "Ruit stond open in tram", note_unreadable: false });
    // The other environment cannot open a note of this one.
    expect((await exportedThere(here)).rides.find((ride) => ride.id === made.rides.morning)).toMatchObject({ note: null, note_unreadable: true });

    ok<ImportResult>(await via(production, there, "POST", "/v1/import", { file, keep_file: [] }));

    const noted = (await exportedThere(there)).rides.filter((ride) => ride.note !== null);
    expect(noted).toEqual([expect.objectContaining({ note: "Ruit stond open in tram", note_unreadable: false })]);
    const sealed = await stored(noted[0]!.id);
    expect(sealed).toMatch(/^\$ba\$2\$/);
    expect(sealed).not.toContain("Ruit stond open");
    // Sealed again, not copied: this environment's key cannot open it.
    expect((await exported(there)).rides.find((ride) => ride.id === noted[0]!.id)).toMatchObject({ note: null, note_unreadable: true });
  });

  it("brings a note changed there back here when the Turfer keeps the file's ride, sealed with this environment's key", async () => {
    const here = await world.turfer();
    const there = await world.turfer();
    const made = await filled(here, "Ruit stond open in tram");
    ok<ImportResult>(await via(production, there, "POST", "/v1/import", { file: await exported(here), keep_file: [] }));

    // There the Turfer changes the note, and exports.
    const rides = ok<{ rides: Ride[] }>(await via(production, there, "GET", "/v1/changes?since=0")).rides;
    const theirs = rides.find((ride) => ride.note !== null)!;
    const write = Object.fromEntries(rideWriteFields.map((field) => [field, theirs[field]]));
    ok(await via(production, there, "PUT", `/v1/rides/${theirs.id}`, { ...write, note: "Toch rechtstreeks", base_version: theirs.version }));
    const back = await exportedThere(there);

    // Here the same departure has another note: which ride to keep?
    const told = ok<ImportResult>(await preview(here, back));
    const conflict = { ride_id: made.rides.morning, version: made.morningVersion };
    expect(told.conflicts).toEqual([expect.objectContaining({ ...conflict, file_ride_id: theirs.id })]);
    expect(ok<ImportResult>(await imported(here, back, [conflict])).counts.rides).toMatchObject({ replaced: 1 });

    expect((await exported(here)).rides.find((ride) => ride.id === made.rides.morning)).toMatchObject({ note: "Toch rechtstreeks", note_unreadable: false });
    const sealed = await stored(made.rides.morning);
    expect(sealed).toMatch(/^\$ba\$1\$/);
    expect(sealed).not.toContain("rechtstreeks");
  });

  it("clears the note here when the Turfer removed it there and keeps the file's ride", async () => {
    const here = await world.turfer();
    const there = await world.turfer();
    const made = await filled(here, "Ruit stond open in tram");
    ok<ImportResult>(await via(production, there, "POST", "/v1/import", { file: await exported(here), keep_file: [] }));

    // There the Turfer removes the note, and exports.
    const rides = ok<{ rides: Ride[] }>(await via(production, there, "GET", "/v1/changes?since=0")).rides;
    const noted = rides.filter((ride) => ride.note !== null);
    expect(noted).toHaveLength(1);
    const write = Object.fromEntries(rideWriteFields.map((field) => [field, noted[0]![field]]));
    ok(await via(production, there, "PUT", `/v1/rides/${noted[0]!.id}`, { ...write, note: null, base_version: noted[0]!.version }));
    const back = await exportedThere(there);

    const conflict = { ride_id: made.rides.morning, version: made.morningVersion };
    expect(ok<ImportResult>(await preview(here, back)).conflicts).toEqual([expect.objectContaining(conflict)]);
    ok<ImportResult>(await imported(here, back, [conflict]));

    expect((await exported(here)).rides.find((ride) => ride.id === made.rides.morning)).toMatchObject({ note: null, note_unreadable: false });
    expect(await stored(made.rides.morning)).toBeNull();
  });

  it("keeps the note here when the file's ride comes from where its note could not be opened: the note alone is no question", async () => {
    const here = await world.turfer();
    const there = await world.turfer();
    const made = await filled(here, "Ruit stond open in tram");
    const before = await stored(made.rides.morning);
    ok<ImportResult>(await via(production, there, "POST", "/v1/import", { file: await exported(here), keep_file: [] }));

    // There the key went, as after a rotation that dropped it too early: the
    // export gives the ride without its note, and says so.
    const keyless = world.appWith({ GOOGLE_ALLOWED_SUB: "200000000000000000000", NOTE_KEYS: `3:${lostKey}` });
    const file = ok<ExportFile>(await via(keyless, there, "GET", "/v1/export"));
    expect(file.rides.filter((ride) => ride.note_unreadable)).toHaveLength(1);

    // Here that ride is the account's ride at its departure: no question,
    // and nothing written.
    const same = ok<ImportResult>(await imported(here, file));
    expect(same.conflicts).toEqual([]);
    expect(same.counts.rides).toMatchObject({ added: 0, present: 3, replaced: 0 });
    expect(await stored(made.rides.morning)).toBe(before);

    // Another difference is a question, and keeping the file's ride keeps
    // the note here.
    const changed = { ...file, rides: file.rides.map((ride) => (ride.note_unreadable ? { ...ride, vehicle_number: "5555" } : ride)) };
    const told = ok<ImportResult>(await preview(here, changed));
    expect(told.conflicts).toEqual([expect.objectContaining({ ride_id: made.rides.morning })]);
    ok<ImportResult>(await imported(here, changed, told.conflicts.map(({ ride_id, version }) => ({ ride_id, version }))));
    expect((await exported(here)).rides.find((ride) => ride.id === made.rides.morning)).toMatchObject({
      note: "Ruit stond open in tram",
      note_unreadable: false,
      vehicle_number: "5555",
    });
  });

  it("keeps a note it cannot open when a file of that environment comes in there, so that the right key still opens it", async () => {
    const t = await world.turfer();
    const made = await filled(t, "Ruit stond open in tram");
    const before = await stored(made.rides.morning);

    // In an environment without the key, as after a key that left NOTE_KEYS
    // too early, or a database restored from the other environment: the
    // export gives the ride without its note, and says so.
    const file = await exportedThere(t);
    expect(file.rides.find((ride) => ride.id === made.rides.morning)).toMatchObject({ note: null, note_unreadable: true });

    // The same ride under another id, as in a file of another account: the
    // same ride at its departure, so no question and nothing written.
    const moved = { ...file, rides: file.rides.map((ride) => (ride.id === made.rides.morning ? { ...ride, id: randomUUID() } : ride)) };
    const same = ok<ImportResult>(await via(production, t, "POST", "/v1/import", { file: moved, keep_file: [] }));
    expect(same.conflicts).toEqual([]);
    expect(same.counts.rides).toMatchObject({ added: 0, present: 3, replaced: 0 });
    expect(await stored(made.rides.morning)).toBe(before);

    // When the Turfer keeps the file's ride at its departure: the file
    // changes the vehicle, and says nothing of the note.
    const changed = { ...file, rides: file.rides.map((ride) => (ride.id === made.rides.morning ? { ...ride, id: randomUUID(), vehicle_number: "5555" } : ride)) };
    const told = ok<ImportPreview>(await via(production, t, "POST", "/v1/import/preview", { file: changed, keep_file: [] }));
    expect(told.conflicts).toEqual([expect.objectContaining({ ride_id: made.rides.morning })]);
    const keep = told.conflicts.map(({ ride_id, version }) => ({ ride_id, version }));
    expect(ok<ImportResult>(await via(production, t, "POST", "/v1/import", { file: changed, keep_file: keep, base_cursor: told.cursor })).counts.rides).toMatchObject({ replaced: 1 });
    expect(await stored(made.rides.morning)).toBe(before);
    expect((await exported(t)).rides.find((ride) => ride.id === made.rides.morning)).toMatchObject({ note: "Ruit stond open in tram", vehicle_number: "5555" });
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

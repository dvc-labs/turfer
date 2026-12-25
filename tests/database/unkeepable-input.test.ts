// Input the database cannot keep, through the API: a number beyond the
// integer column of a version, a NUL in a text, and a day in the year 0000.
// Each fits what a schema used to ask and then failed in Postgres, as a 500
// with nothing for a client to act on. The shared schemas refuse them now,
// as validation_failed, before anything reaches the database. On a real
// Postgres; all data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestClock } from "../../apps/server/src/clock.ts";
import { type Method, type Turfer, type Turfers, codeOf, startTurfers } from "./turfers.ts";

let world: Turfers;
let t: Turfer;
let made: { line: string; from: string; to: string; ride: string };

// 11:00 on 20 December 2026 in Brussels.
const clock = new TestClock("2026-12-20T10:00:00Z");
// One past what the integer column of a version holds.
const beyond = 2_147_483_648;

const ride = (values: object = {}) => ({
  service_date: "2026-12-02",
  line_id: made.line,
  route_id: null,
  from_stop_id: made.from,
  to_stop_id: made.to,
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
const pass = (values: object = {}) => ({ name: "Testpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2026-12-31", minimum_rides: 10, base_version: 0, ...values });

beforeAll(async () => {
  world = await startTurfers(clock);
  t = await world.turfer();
  made = { line: randomUUID(), from: randomUUID(), to: randomUUID(), ride: randomUUID() };
  for (const [url, body] of [
    [`/v1/lines/${made.line}`, { public_number: "3", mode: "bus", base_version: 0 }],
    [`/v1/stops/${made.from}`, { name: "Teststad Station", municipality: null, base_version: 0 }],
    [`/v1/stops/${made.to}`, { name: "Teststad Markt", municipality: null, base_version: 0 }],
    [`/v1/rides/${made.ride}`, ride()],
  ] as const) {
    expect((await t.call("PUT", url, body)).statusCode, url).toBe(200);
  }
});

afterAll(() => world.close());

const everything = async () => (await t.call("GET", "/v1/changes?since=0")).body;

describe("input the database cannot keep", () => {
  const cases: [name: string, method: Method, url: () => string, body: (() => object) | undefined][] = [
    ["the changes since a number beyond the integer", "GET", () => `/v1/changes?since=${String(beyond)}`, undefined],
    ["a wipe on a version beyond the integer", "DELETE", () => `/v1/rides/${made.ride}?base_version=${String(beyond)}`, undefined],
    ["a write on a version beyond the integer", "PUT", () => `/v1/rides/${made.ride}`, () => ride({ base_version: beyond })],
    ["a NUL in the number of a line", "PUT", () => `/v1/lines/${randomUUID()}`, () => ({ public_number: "7\u0000", mode: "bus", base_version: 0 })],
    ["a NUL in the name of a stop", "PUT", () => `/v1/stops/${randomUUID()}`, () => ({ name: "Teststad\u0000Park", municipality: null, base_version: 0 })],
    ["a NUL in the municipality of a stop", "PUT", () => `/v1/stops/${randomUUID()}`, () => ({ name: "Park", municipality: "Test\u0000stad", base_version: 0 })],
    ["a NUL in the number of a vehicle", "PUT", () => `/v1/rides/${randomUUID()}`, () => ride({ planned_departure: "08:00", vehicle_number: "55\u000012" })],
    ["a NUL in a note", "PUT", () => `/v1/rides/${randomUUID()}`, () => ride({ planned_departure: "08:10", note: "Druk\u0000" })],
    ["a NUL in the name of a pass", "PUT", () => `/v1/wallet/${randomUUID()}`, () => pass({ name: "Winter\u0000pas" })],
    ["a pass from a day in the year 0000", "PUT", () => `/v1/wallet/${randomUUID()}`, () => pass({ first_day: "0000-12-01" })],
    ["the rides from a day in the year 0000", "GET", () => "/v1/rides?from=0000-01-01&to=2026-12-31", undefined],
  ];
  it.each(cases)("refuses %s as input that does not fit, and writes nothing", async (_name, method, url, body) => {
    const before = await everything();
    const answer = await t.call(method, url(), body?.());

    expect(codeOf(answer), answer.body).toEqual([400, "validation_failed"]);
    expect(await everything()).toBe(before);
  });

  // The largest number that fits is a version like any other.
  it("takes the largest number a version can be", async () => {
    const answer = await t.call("GET", "/v1/changes?since=2147483647");

    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.json<{ rides: unknown[] }>().rides).toEqual([]);
    expect(codeOf(await t.call("PUT", `/v1/rides/${made.ride}`, ride({ note: "Later", base_version: 2147483647 })))).toEqual([409, "version_conflict"]);
  });

  // The first day there is: the year 1.
  it("takes a day in the year 1", async () => {
    expect((await t.call("GET", "/v1/rides?from=0001-01-01&to=2026-12-31")).statusCode).toBe(200);
  });
});

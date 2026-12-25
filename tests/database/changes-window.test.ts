// What /v1/changes gives when a write commits while it reads, and a ride on
// a pass that was wiped. Two rules of the server that no test held (review
// of phase 3). On a real Postgres; all data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestClock } from "../../apps/server/src/clock.ts";
import { type Turfer, type Turfers, codeOf, startTurfers } from "./turfers.ts";

let world: Turfers;

// 11:00 on 20 December 2026 in Brussels.
const clock = new TestClock("2026-12-20T10:00:00Z");

beforeAll(async () => {
  world = await startTurfers(clock);
});

afterAll(() => world.close());

interface Changes {
  cursor: number;
  rides: { id: string; version: number }[];
  lines: { id: string }[];
  stops: { id: string }[];
  routes: { id: string }[];
  segments: unknown[];
  line_colors: unknown[];
  wallet: { id: string }[];
}

const put = async (t: Turfer, url: string, body: object) => {
  const answer = await t.call("PUT", url, body);
  expect(answer.statusCode, `${url} ${answer.body}`).toBe(200);
  return answer.json<{ version: number }>();
};
const changes = async (t: Turfer, since: number) => {
  const answer = await t.call("GET", `/v1/changes?since=${String(since)}`);
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json<Changes>();
};
const ride = (made: { line: string; from: string; to: string }, values: object = {}) => ({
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

describe("the changes of an account", () => {
  // The server reads the clock of the account first and then its rows, one
  // kind after the other. A write that commits in between has a version
  // above that clock: it waits for the next time, with the cursor that asks
  // for it. Given at once, a device would hold a ride whose line it has not
  // got, and the cursor it got back would bring the same rows again.
  it("give no row above the clock they read, and give it the next time", async () => {
    const t = await world.turfer();
    const made = { line: randomUUID(), from: randomUUID(), to: randomUUID(), route: randomUUID(), ride: randomUUID(), pass: randomUUID() };
    const before = (await changes(t, 0)).cursor;
    await put(t, `/v1/lines/${made.line}`, { public_number: "3", mode: "bus", base_version: 0 });
    await put(t, `/v1/stops/${made.from}`, { name: "Teststad Station", municipality: null, base_version: 0 });
    await put(t, `/v1/stops/${made.to}`, { name: "Teststad Markt", municipality: null, base_version: 0 });
    await put(t, `/v1/line-colors/${made.line}`, { color: "#E40521", base_version: 0 });
    await put(t, `/v1/routes/${made.route}`, { line_id: made.line, stop_ids: [made.from, made.to], base_version: 0 });
    await put(t, `/v1/segments/${made.from}/${made.to}`, { distance_m: 1200, duration_s: 180, base_version: 0 });
    await put(t, `/v1/wallet/${made.pass}`, { name: "Testpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2026-12-31", minimum_rides: 10, base_version: 0 });
    const last = await put(t, `/v1/rides/${made.ride}`, ride(made));

    // As at the moment the clock was read: all of those commit after it.
    const setClock = (to: number) => world.env.owner.query("update app.sync_clock set last_version = $1 where profile_id = $2", [to, t.profileId]);
    await setClock(before);
    try {
      const early = await changes(t, 0);
      expect(early.cursor).toBe(before);
      expect([early.rides, early.lines, early.stops, early.routes, early.segments, early.line_colors, early.wallet].map((rows) => rows.length)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    } finally {
      await setClock(last.version);
    }

    const next = await changes(t, before);
    expect(next.cursor).toBe(last.version);
    expect([next.rides, next.lines, next.stops, next.routes, next.segments, next.line_colors, next.wallet].map((rows) => rows.length)).toEqual([1, 1, 2, 1, 1, 1, 1]);
  });
});

describe("a ride on a pass that was wiped", () => {
  // The server asks of the product of a ride only that it is the account's
  // own, also once it is wiped: a ride that had the pass keeps it, and a new
  // ride on it is taken as well. The played API says the same, from the code
  // alone until now. Whether a new ride on a wiped pass should be refused is
  // an open choice; this holds what the server does until it is made.
  it("is kept, and a new ride on that pass is taken as well", async () => {
    const t = await world.turfer();
    const made = { line: randomUUID(), from: randomUUID(), to: randomUUID(), pass: randomUUID(), ride: randomUUID(), later: randomUUID() };
    await put(t, `/v1/lines/${made.line}`, { public_number: "3", mode: "bus", base_version: 0 });
    await put(t, `/v1/stops/${made.from}`, { name: "Teststad Station", municipality: null, base_version: 0 });
    await put(t, `/v1/stops/${made.to}`, { name: "Teststad Markt", municipality: null, base_version: 0 });
    const pass = await put(t, `/v1/wallet/${made.pass}`, { name: "Testpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2026-12-31", minimum_rides: 10, base_version: 0 });
    const first = await put(t, `/v1/rides/${made.ride}`, ride(made, { wallet_item_id: made.pass }));
    expect((await t.call("DELETE", `/v1/wallet/${made.pass}?base_version=${String(pass.version)}`)).statusCode).toBe(200);

    // The ride that had it is changed and keeps it.
    const changed = await t.call("PUT", `/v1/rides/${made.ride}`, ride(made, { wallet_item_id: made.pass, note: "Later", base_version: first.version }));
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<{ wallet_item_id: string }>().wallet_item_id).toBe(made.pass);
    // A new ride on the wiped pass.
    const later = await t.call("PUT", `/v1/rides/${made.later}`, ride(made, { planned_departure: "17:05", wallet_item_id: made.pass }));
    expect(later.statusCode, later.body).toBe(200);
    // A pass that never was the account's is refused, as before.
    expect(codeOf(await t.call("PUT", `/v1/rides/${randomUUID()}`, ride(made, { planned_departure: "18:00", wallet_item_id: randomUUID() })))).toEqual([400, "reference_not_found"]);
  });
});

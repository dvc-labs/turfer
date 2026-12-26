// The rides API of step 3.3, against a real Postgres and the real app, with
// Turfers signed in through Google as played by tests/database/google.ts.
// Each route on a profile's data has an IDOR test with two users; the rules
// for rides each have their own error code; a device with an old version
// never overwrites a newer one. All data is made up.
import { randomUUID } from "node:crypto";
import { themeChoices } from "@turfer/core";
import type { LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { App } from "../../apps/server/src/app.ts";
import { TestClock } from "../../apps/server/src/clock.ts";
import { routesOf } from "../../apps/server/src/http/routes.ts";
import { type IdorSetup, idorSuite } from "../http/idor.ts";
import { origin } from "./google.ts";
import type { Env } from "./harness.ts";
import { type Method, type Turfer, type Turfers, codeOf, startTurfers } from "./turfers.ts";

let world: Turfers;
let env: Env;
let line: string;
let stops: [string, string, string];
let logLines: string[];
const turfer = () => world.turfer();

// 11:00 on 20 December 2026 in Brussels.
const clock = new TestClock("2026-12-20T10:00:00Z");
const today = "2026-12-20";

beforeAll(async () => {
  world = await startTurfers(clock);
  ({ env, line, stops, logLines } = world);
});

afterAll(() => world.close());

const rideBody = (overrides: Record<string, unknown> = {}) => ({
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
  base_version: 0,
  ...overrides,
});

interface RideAnswer {
  id: string;
  version: number;
  deleted: boolean;
  [field: string]: unknown;
}

async function putRide(t: Turfer, overrides: Record<string, unknown> = {}, id: string = randomUUID()) {
  const response = await t.call("PUT", `/v1/rides/${id}`, rideBody(overrides));
  return { id, response, ride: response.json<RideAnswer>() };
}

const passBody = (overrides: Record<string, unknown> = {}) => ({
  name: "Winterpas",
  price_cents: 3100,
  first_day: "2026-12-06",
  last_day: "2027-01-05",
  minimum_rides: 10,
  base_version: 0,
  ...overrides,
});

describe("without a session", () => {
  it("every route but a public one answers unauthenticated, and makes nothing", async () => {
    const app = world.appWith();
    // Valid input for every route, so that only the missing session counts.
    const valid: Record<string, { url: string; payload?: object }> = {
      getMe: { url: "/v1/me" },
      putMe: { url: "/v1/me", payload: { theme: "dark", base_version: 1 } },
      listRides: { url: `/v1/rides?from=2026-12-01&to=${today}` },
      // A day in the future too: the session is checked before any rule.
      putRide: { url: `/v1/rides/${randomUUID()}`, payload: rideBody({ service_date: "2026-12-25" }) },
      deleteRide: { url: `/v1/rides/${randomUUID()}?base_version=1` },
      listChanges: { url: "/v1/changes?since=0" },
      listLineColors: { url: "/v1/line-colors" },
      putLineColor: { url: `/v1/line-colors/${randomUUID()}`, payload: { color: "#FFD800", base_version: 0 } },
      deleteLineColor: { url: `/v1/line-colors/${randomUUID()}?base_version=1` },
      listWallet: { url: "/v1/wallet" },
      putWalletItem: { url: `/v1/wallet/${randomUUID()}`, payload: passBody() },
      deleteWalletItem: { url: `/v1/wallet/${randomUUID()}?base_version=1` },
      listLines: { url: "/v1/lines" },
      putLine: { url: `/v1/lines/${randomUUID()}`, payload: { public_number: "70a", mode: "bus", base_version: 0 } },
      deleteLine: { url: `/v1/lines/${randomUUID()}?base_version=1` },
      listStops: { url: "/v1/stops" },
      putStop: { url: `/v1/stops/${randomUUID()}`, payload: { name: "Teststad Brug", municipality: null, base_version: 0 } },
      deleteStop: { url: `/v1/stops/${randomUUID()}?base_version=1` },
      listRoutes: { url: "/v1/routes" },
      putRoute: { url: `/v1/routes/${randomUUID()}`, payload: { line_id: line, stop_ids: stops, base_version: 0 } },
      deleteRoute: { url: `/v1/routes/${randomUUID()}?base_version=1` },
      listSegments: { url: "/v1/segments" },
      putSegment: {
        url: `/v1/segments/${stops[0]}/${stops[1]}`,
        payload: { distance_m: 600, duration_s: 120, base_version: 0 },
      },
      deleteSegment: { url: `/v1/segments/${stops[0]}/${stops[1]}?base_version=1` },
      // The export and the import, with a file that is no export of Turfer:
      // the session comes first, before the file is read.
      getExport: { url: "/v1/export" },
      previewImport: { url: "/v1/import/preview", payload: { file: { app: "another-app" }, keep_file: [] } },
      postImport: { url: "/v1/import", payload: { file: { app: "another-app" }, keep_file: [] } },
      // Shared data, the same for everyone, but only for a signed-in Turfer.
      listRewards: { url: "/v1/rewards" },
      getTariffs: { url: "/v1/tariffs" },
    };
    const profiles = await env.owner.query<{ n: number }>("select count(*)::int as n from app.profile");

    const closed = routesOf(app).filter((route) => route.access !== "public");
    expect(closed.map((route) => route.operationId).sort()).toEqual(Object.keys(valid).sort());
    for (const route of closed) {
      const input = valid[route.operationId]!;
      const response = await app.inject({
        method: route.method.toUpperCase() as Method,
        url: input.url,
        headers: { origin },
        ...(input.payload ? { payload: input.payload } : {}),
      });
      expect([route.operationId, ...codeOf(response)]).toEqual([route.operationId, 401, "unauthenticated"]);
    }
    expect((await env.owner.query<{ n: number }>("select count(*)::int as n from app.profile")).rows).toEqual(profiles.rows);
  });

  // Review of phase 3: the input came first, so a visitor without a session
  // learnt from validation_failed which fields a route takes. Now the
  // session comes first: wrong input in every place gets only 401 and a code.
  it("checks no input of a route before its session, and names no field", async () => {
    const app = world.appWith();
    for (const route of routesOf(app).filter((each) => each.access !== "public")) {
      const response = await app.inject({
        method: route.method.toUpperCase() as Method,
        url: `${route.path.replace(/\{\w+\}/g, "abc")}?since=never&base_version=nul&from=x`,
        headers: { origin },
        ...(route.method === "get" || route.method === "delete" ? {} : { payload: { file: [], keep_file: {}, theme: 7, note: 1 } }),
      });
      expect([route.operationId, response.statusCode, response.json()]).toEqual([route.operationId, 401, { code: "unauthenticated" }]);
    }
  });

  // A signed-in Turfer still hears which field is wrong.
  it("names the wrong fields to a signed-in Turfer", async () => {
    const t = await turfer();
    const response = await t.call("DELETE", "/v1/rides/abc");

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "validation_failed", fields: [{ in: "params", path: "id" }, { in: "query", path: "base_version" }] });
  });
});

describe("the profile and its settings", () => {
  it("is made on first use, with Dutch, the system's theme and no sharing", async () => {
    const t = await turfer();
    const again = await t.call("GET", "/v1/me");
    const rows = await env.owner.query<{ n: number }>("select count(*)::int as n from app.profile where id = $1", [t.profileId]);

    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ locale: "nl", theme: "system", share_dashboard: false, version: expect.any(Number) as number });
    expect(rows.rows[0]?.n).toBe(1);
  });

  it("keeps the chosen theme in the account, so that it holds on every device", async () => {
    const t = await turfer();
    const me = (await t.call("GET", "/v1/me")).json<{ version: number }>();
    const changed = await t.call("PUT", "/v1/me", { theme: "dark", base_version: me.version });

    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ theme: "dark" });
    expect((await t.call("GET", "/v1/me")).json()).toMatchObject({ theme: "dark" });
  });

  // Every theme of the list fits the account: the database knows the same
  // list as the API (migration 0013 added Dark (OLED)).
  it.each([...themeChoices])("keeps the theme %s in the account", async (theme) => {
    const t = await turfer();
    const me = (await t.call("GET", "/v1/me")).json<{ version: number }>();
    await t.call("PUT", "/v1/me", { theme: "light", base_version: me.version });
    const changed = await t.call("PUT", "/v1/me", { theme, base_version: me.version + 1 });

    expect(changed.statusCode, changed.body).toBe(200);
    expect((await t.call("GET", "/v1/me")).json()).toMatchObject({ theme });
  });

  it("refuses a theme from a device with an older version, and a theme that does not exist", async () => {
    const t = await turfer();
    const first = (await t.call("GET", "/v1/me")).json<{ version: number }>();
    await t.call("PUT", "/v1/me", { theme: "light", base_version: first.version });

    expect(codeOf(await t.call("PUT", "/v1/me", { theme: "dark", base_version: first.version }))).toEqual([409, "version_conflict"]);
    expect(codeOf(await t.call("PUT", "/v1/me", { theme: "sepia", base_version: first.version }))).toEqual([400, "validation_failed"]);
    expect((await t.call("GET", "/v1/me")).json()).toMatchObject({ theme: "light" });
  });

  idorSuite("getMe", async () => {
    const a = await turfer();
    const b = await turfer();
    const version = (await a.call("GET", "/v1/me")).json<{ version: number }>().version;
    await a.call("PUT", "/v1/me", { theme: "dark", base_version: version });
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "GET", url: "/v1/me" },
      ownerMarks: ['"theme":"dark"'],
    } satisfies IdorSetup;
  });

  // Both profiles stand at the same version, so the same request is a valid
  // change for each: B's changes B's theme, never A's.
  idorSuite("putMe", async () => {
    const a = await turfer();
    const b = await turfer();
    const version = (await a.call("GET", "/v1/me")).json<{ version: number }>().version;
    expect((await b.call("GET", "/v1/me")).json<{ version: number }>().version).toBe(version);
    await a.call("PUT", "/v1/me", { theme: "dark", base_version: version });
    await b.call("PUT", "/v1/me", { theme: "light", base_version: version });
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "PUT", url: "/v1/me", payload: { theme: "system", base_version: version + 1 } },
      read: { method: "GET", url: "/v1/me" },
      ownerMarks: ['"theme":"dark"'],
    } satisfies IdorSetup;
  });
});

describe("the first day for rides", () => {
  // Done when: a ride on 30 November 2026 at 23:59 is refused, one on
  // 1 December at 00:00 is saved.
  it("refuses 30 November 2026 at 23:59 with a code of its own, and takes 1 December at 00:00", async () => {
    const t = await turfer();
    const before = await putRide(t, { service_date: "2026-11-30", planned_departure: "23:59" });
    const first = await putRide(t, { service_date: "2026-12-01", planned_departure: "00:00" });

    expect(codeOf(before.response)).toEqual([400, "ride_before_first_day"]);
    expect(before.response.json()).toMatchObject({ fields: [{ in: "body", path: "service_date", issue: "ride_before_first_day" }] });
    expect(first.response.statusCode).toBe(200);
    expect(first.ride).toMatchObject({ service_date: "2026-12-01", planned_departure: "00:00" });
  });
});

describe("no ride later than today in Brussels", () => {
  it("refuses a ride for tomorrow, and takes one for today", async () => {
    const t = await turfer();

    expect(codeOf((await putRide(t, { service_date: "2026-12-21" })).response)).toEqual([400, "ride_in_future"]);
    expect((await putRide(t, { service_date: today, planned_departure: "23:30" })).response.statusCode).toBe(200);
  });

  // At half past midnight in Brussels it is still the evening before in UTC.
  it("goes by the clock in Brussels, not by UTC", async () => {
    const t = await turfer();
    clock.set("2026-12-20T23:30:00Z");
    try {
      expect((await putRide(t, { service_date: "2026-12-21" })).response.statusCode).toBe(200);
      expect(codeOf((await putRide(t, { service_date: "2026-12-22" })).response)).toEqual([400, "ride_in_future"]);
    } finally {
      clock.set("2026-12-20T10:00:00Z");
    }
  });

  it("also refuses moving a ride to tomorrow", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t);

    const moved = await putRide(t, { service_date: "2026-12-21", base_version: ride.version }, id);
    expect(codeOf(moved.response)).toEqual([400, "ride_in_future"]);
  });
});

describe("one ride per departure time", () => {
  it("refuses a second ride of the account that leaves at the same time on the same day", async () => {
    const t = await turfer();
    const other = await turfer();
    await putRide(t, { planned_departure: "07:42" });

    expect(codeOf((await putRide(t, { planned_departure: "07:42", line_id: line })).response)).toEqual([409, "ride_departure_taken"]);
    expect((await putRide(t, { planned_departure: "07:42", service_date: "2026-12-15" })).response.statusCode).toBe(200);
    expect((await putRide(other, { planned_departure: "07:42" })).response.statusCode).toBe(200);
  });

  it("compares nothing for rides without a time, and a wiped ride frees its time", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t, { planned_departure: "08:10" });

    expect((await putRide(t)).response.statusCode).toBe(200);
    expect((await putRide(t)).response.statusCode).toBe(200);
    await t.call("DELETE", `/v1/rides/${id}?base_version=${String(ride.version)}`);
    expect((await putRide(t, { planned_departure: "08:10" })).response.statusCode).toBe(200);
  });
});

describe("rides per day", () => {
  // Done when: the eleventh ride of a day is refused, at the default setting.
  it("refuses the eleventh ride of a day at the default of 10, and wiped rides do not count", async () => {
    const t = await turfer();
    const saved = [];
    for (let i = 0; i < 10; i++) saved.push(await putRide(t, { planned_departure: `0${String(i)}:00` }));
    expect(saved.map(({ response }) => response.statusCode)).toEqual(Array(10).fill(200));

    expect(codeOf((await putRide(t, { planned_departure: "10:00" })).response)).toEqual([409, "ride_day_full"]);
    expect((await putRide(t, { planned_departure: "10:00", service_date: "2026-12-15" })).response.statusCode).toBe(200);

    const first = saved[0]!;
    await t.call("DELETE", `/v1/rides/${first.id}?base_version=${String(first.ride.version)}`);
    expect((await putRide(t, { planned_departure: "10:00" })).response.statusCode).toBe(200);
  });

  it("follows the setting in the database", async () => {
    const t = await turfer();
    await env.owner.query(`insert into app.setting (key, value) values ('rides_per_day', '2')`);
    try {
      await putRide(t, { planned_departure: "07:00", service_date: "2026-12-16" });
      await putRide(t, { planned_departure: "08:00", service_date: "2026-12-16" });

      expect(codeOf((await putRide(t, { planned_departure: "09:00", service_date: "2026-12-16" })).response)).toEqual([409, "ride_day_full"]);
    } finally {
      await env.owner.query(`delete from app.setting where key = 'rides_per_day'`);
    }
  });

  it("counts a ride moved to a full day, but lets a ride on a full day be changed", async () => {
    const t = await turfer();
    await env.owner.query(`insert into app.setting (key, value) values ('rides_per_day', '1')`);
    try {
      const there = await putRide(t, { service_date: "2026-12-17" });
      const elsewhere = await putRide(t, { service_date: "2026-12-18" });

      const moved = await putRide(t, { service_date: "2026-12-17", base_version: elsewhere.ride.version }, elsewhere.id);
      expect(codeOf(moved.response)).toEqual([409, "ride_day_full"]);
      const changed = await putRide(t, { service_date: "2026-12-17", detour: true, base_version: there.ride.version }, there.id);
      expect(changed.response.statusCode).toBe(200);
    } finally {
      await env.owner.query(`delete from app.setting where key = 'rides_per_day'`);
    }
  });

  // Undo is a put on the tombstone: the ride that comes back counts again,
  // also on its own day, which may have filled up since it was wiped.
  it("counts a wiped ride that comes back, on a day that filled up meanwhile", async () => {
    const t = await turfer();
    await env.owner.query(`insert into app.setting (key, value) values ('rides_per_day', '1')`);
    try {
      const { id, ride } = await putRide(t, { service_date: "2026-12-14", planned_departure: "07:00" });
      const wiped = await t.call("DELETE", `/v1/rides/${id}?base_version=${String(ride.version)}`);
      await putRide(t, { service_date: "2026-12-14", planned_departure: "08:00" });

      const back = await putRide(t, { service_date: "2026-12-14", planned_departure: "07:00", base_version: wiped.json<RideAnswer>().version }, id);
      expect(codeOf(back.response)).toEqual([409, "ride_day_full"]);
      const kept = await t.call("GET", "/v1/changes?since=0");
      expect(kept.json<{ rides: RideAnswer[] }>().rides.find((one) => one.id === id)).toMatchObject({ deleted: true });
    } finally {
      await env.owner.query(`delete from app.setting where key = 'rides_per_day'`);
    }
  });

  it("lets no more than 10 through when 11 arrive at the same time", async () => {
    const t = await turfer();
    const responses = await Promise.all(
      Array.from({ length: 11 }, (_, i) => putRide(t, { service_date: "2026-12-19", planned_departure: `1${String(i % 10)}:${i === 10 ? "30" : "00"}` })),
    );
    const codes = responses.map(({ response }) => codeOf(response));

    expect(codes.filter(([status]) => status === 200)).toHaveLength(10);
    expect(codes.filter(([, code]) => code === "ride_day_full")).toHaveLength(1);
  });
});

describe("versions: two devices", () => {
  // Done when: a device that sends an old version is refused and never
  // overwrites the newer ride.
  it("refuses the change of a device that has an older version, and keeps the newer ride", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t, { distance_m: 4000 });
    const phone = await putRide(t, { distance_m: 4200, base_version: ride.version }, id);
    const tablet = await putRide(t, { distance_m: 9900, base_version: ride.version }, id);

    expect(phone.response.statusCode).toBe(200);
    expect(phone.ride.version).toBeGreaterThan(ride.version);
    expect(codeOf(tablet.response)).toEqual([409, "version_conflict"]);
    const list = await t.call("GET", "/v1/rides?from=2026-12-14&to=2026-12-14");
    expect(list.json<RideAnswer[]>().map((r) => [r.id, r["distance_m"], r.version])).toEqual([[id, 4200, phone.ride.version]]);
  });

  it("refuses wiping a ride from a device that has an older version", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t);
    await putRide(t, { detour: true, base_version: ride.version }, id);

    expect(codeOf(await t.call("DELETE", `/v1/rides/${id}?base_version=${String(ride.version)}`))).toEqual([409, "version_conflict"]);
  });
});

// Two devices that write at the same moment, on the same version: one wins,
// the other hears of a conflict, and nothing is lost without a word. Each
// round is a race, so a few rounds give a lost write every chance to show.
describe("two devices at the same moment", () => {
  const rounds = 6;
  const statuses = (responses: LightMyRequestResponse[]) => responses.map((response) => response.statusCode).sort();

  it("change the theme: one wins, the other gets version_conflict", async () => {
    const t = await turfer();
    for (let round = 0; round < rounds; round++) {
      const { version } = (await t.call("GET", "/v1/me")).json<{ version: number }>();
      const both = await Promise.all(
        (["light", "dark"] as const).map((theme) => t.call("PUT", "/v1/me", { theme, base_version: version })),
      );
      expect(statuses(both)).toEqual([200, 409]);
    }
  });

  it("change a line colour: one wins, the other gets version_conflict", async () => {
    const t = await turfer();
    let { version } = (await t.call("PUT", `/v1/line-colors/${line}`, { color: "#E40521", base_version: 0 })).json<{ version: number }>();
    for (let round = 0; round < rounds; round++) {
      const both = await Promise.all(
        ["#19A070", "#0056A4"].map((color) => t.call("PUT", `/v1/line-colors/${line}`, { color, base_version: version })),
      );
      expect(statuses(both)).toEqual([200, 409]);
      version = both.find((response) => response.statusCode === 200)!.json<{ version: number }>().version;
    }
  });

  it("change a pass: one wins, the other gets version_conflict", async () => {
    const t = await turfer();
    const id = randomUUID();
    let { version } = (await t.call("PUT", `/v1/wallet/${id}`, passBody())).json<{ version: number }>();
    for (let round = 0; round < rounds; round++) {
      const both = await Promise.all(
        [11, 12].map((minimum_rides) => t.call("PUT", `/v1/wallet/${id}`, passBody({ minimum_rides, base_version: version }))),
      );
      expect(statuses(both)).toEqual([200, 409]);
      version = both.find((response) => response.statusCode === 200)!.json<{ version: number }>().version;
    }
  });

  // The same new pass sent twice, the second while the first is still being
  // saved: both get the pass, as after a lost answer.
  it("make the same pass twice at once: both get it", async () => {
    const t = await turfer();
    for (let round = 0; round < rounds; round++) {
      const id = randomUUID();
      const both = await Promise.all([1, 2].map(() => t.call("PUT", `/v1/wallet/${id}`, passBody())));
      expect(statuses(both)).toEqual([200, 200]);
      expect(both[0]!.json()).toEqual(both[1]!.json());
    }
  });
});

describe("writes are idempotent", () => {
  it("sending the same new ride twice, as after a lost answer, gives one ride and the same answer", async () => {
    const t = await turfer();
    const id = randomUUID();
    const first = await putRide(t, { planned_departure: "06:15" }, id);
    const second = await putRide(t, { planned_departure: "06:15" }, id);

    expect(second.response.statusCode).toBe(200);
    expect(second.ride).toEqual(first.ride);
    const n = await env.owner.query<{ n: number }>("select count(*)::int as n from app.ride where id = $1", [id]);
    expect(n.rows[0]?.n).toBe(1);
  });

  it("sending the same change twice gives the same answer, not a conflict", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t);
    const first = await putRide(t, { detour: true, base_version: ride.version }, id);
    const second = await putRide(t, { detour: true, base_version: ride.version }, id);

    expect(second.response.statusCode).toBe(200);
    expect(second.ride).toEqual(first.ride);
  });

  it("wiping twice gives the same tombstone, and a put on it brings the ride back", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t, { planned_departure: "09:09" });
    const wiped = await t.call("DELETE", `/v1/rides/${id}?base_version=${String(ride.version)}`);
    const again = await t.call("DELETE", `/v1/rides/${id}?base_version=${String(ride.version)}`);

    expect(wiped.json()).toMatchObject({ id, deleted: true });
    expect(again.json()).toEqual(wiped.json());
    const back = await putRide(t, { planned_departure: "09:09", base_version: wiped.json<RideAnswer>().version }, id);
    expect(back.response.statusCode).toBe(200);
    expect(back.ride).toMatchObject({ id, deleted: false, planned_departure: "09:09" });
  });

  it("answers not_found for a change to a ride that does not exist", async () => {
    const t = await turfer();

    expect(codeOf((await putRide(t, { base_version: 3 })).response)).toEqual([404, "not_found"]);
    expect(codeOf(await t.call("DELETE", `/v1/rides/${randomUUID()}?base_version=3`))).toEqual([404, "not_found"]);
  });
});

describe("a ride", () => {
  it("comes back as it was written, with its times on the clock and where its distance comes from", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t, {
      planned_departure: "07:42",
      planned_arrival: "08:05",
      departure_delay_min: 3,
      arrival_delay_min: -1,
      distance_m: 6400,
      vehicle_number: "2318",
      detour: true,
    });

    expect(ride).toEqual({
      ...rideBody({
        planned_departure: "07:42",
        planned_arrival: "08:05",
        departure_delay_min: 3,
        arrival_delay_min: -1,
        distance_m: 6400,
        vehicle_number: "2318",
        detour: true,
      }),
      base_version: undefined,
      id,
      distance_source: "manual",
      note_unreadable: false,
      version: expect.any(Number) as number,
      deleted: false,
    });
    expect((await putRide(t, { planned_departure: "07:50" })).ride["distance_source"]).toBeNull();
  });

  // Only the server says a distance came from the catalogue (step 5.1).
  it("lets a device claim no source for its distance", async () => {
    const t = await turfer();
    const { ride } = await putRide(t, { distance_m: 1200, distance_source: "catalogue" });

    expect(ride["distance_source"]).toBe("manual");
  });

  it("keeps its note encrypted in the database, and shows it to its owner", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t, { note: "Bus stond stil bij de markt" });
    const stored = await env.owner.query<{ note: string }>("select note from app.ride where id = $1", [id]);

    expect(ride["note"]).toBe("Bus stond stil bij de markt");
    expect(stored.rows[0]?.note).toMatch(/^\$ba\$1\$[0-9a-f]+$/);
    expect(JSON.stringify(stored.rows)).not.toContain("markt");
    expect(logLines.join("\n")).not.toContain("stil bij de markt");
  });

  it("refuses a note longer than 30 characters", async () => {
    const t = await turfer();

    expect(codeOf((await putRide(t, { note: "x".repeat(31) })).response)).toEqual([400, "validation_failed"]);
  });

  it("can point only at stops, lines and passes it may see", async () => {
    const a = await turfer();
    const b = await turfer();
    const privateStop = randomUUID();
    await env.as(a.profileId, (q) => q(`insert into app.stop (id, profile_id, name) values ($1, $2, 'Halte van A')`, [privateStop, a.profileId]));
    const pass = randomUUID();
    await a.call("PUT", `/v1/wallet/${pass}`, passBody());

    expect(codeOf((await putRide(b, { to_stop_id: privateStop })).response)).toEqual([400, "reference_not_found"]);
    expect(codeOf((await putRide(b, { line_id: randomUUID() })).response)).toEqual([400, "reference_not_found"]);
    expect(codeOf((await putRide(b, { wallet_item_id: pass })).response)).toEqual([400, "reference_not_found"]);
    expect((await putRide(a, { to_stop_id: privateStop, wallet_item_id: pass })).response.statusCode).toBe(200);
  });

  it("is listed by period, without wiped rides, in the order of the day", async () => {
    const t = await turfer();
    const late = await putRide(t, { service_date: "2026-12-10", planned_departure: "18:00" });
    const early = await putRide(t, { service_date: "2026-12-10", planned_departure: "07:00" });
    const wiped = await putRide(t, { service_date: "2026-12-10", planned_departure: "12:00" });
    await putRide(t, { service_date: "2026-12-12" });
    await t.call("DELETE", `/v1/rides/${wiped.id}?base_version=${String(wiped.ride.version)}`);

    const list = await t.call("GET", "/v1/rides?from=2026-12-09&to=2026-12-11");
    expect(list.json<RideAnswer[]>().map((r) => r.id)).toEqual([early.id, late.id]);
    expect(codeOf(await t.call("GET", "/v1/rides?from=2026-12-11&to=2026-12-09"))).toEqual([400, "validation_failed"]);
  });

  idorSuite("listRides", async () => {
    const a = await turfer();
    const b = await turfer();
    const mine = await putRide(a);
    await putRide(b);
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "GET", url: "/v1/rides?from=2026-12-01&to=2026-12-20" },
      ownerMarks: [mine.id],
    } satisfies IdorSetup;
  });

  idorSuite("putRide", async () => {
    const a = await turfer();
    const b = await turfer();
    const mine = await putRide(a, { planned_departure: "07:00" });
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "PUT", url: `/v1/rides/${mine.id}`, payload: rideBody({ planned_departure: "21:00", base_version: mine.ride.version }) },
      read: { method: "GET", url: "/v1/rides?from=2026-12-01&to=2026-12-20" },
    } satisfies IdorSetup;
  });

  // A new ride with the id of someone else's: the id is taken, and nothing
  // of the owner's is shown or changed.
  idorSuite("putRide", async () => {
    const a = await turfer();
    const b = await turfer();
    const mine = await putRide(a, { planned_departure: "07:00" });
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "PUT", url: `/v1/rides/${mine.id}`, payload: rideBody({ planned_departure: "07:00", base_version: 0 }) },
      read: { method: "GET", url: "/v1/rides?from=2026-12-01&to=2026-12-20" },
    } satisfies IdorSetup;
  });

  idorSuite("deleteRide", async () => {
    const a = await turfer();
    const b = await turfer();
    const mine = await putRide(a);
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "DELETE", url: `/v1/rides/${mine.id}?base_version=${String(mine.ride.version)}` },
      read: { method: "GET", url: "/v1/rides?from=2026-12-01&to=2026-12-20" },
    } satisfies IdorSetup;
  });
});

// A note whose key version is no longer in NOTE_KEYS, or that a key of
// another environment sealed (after a restore), cannot be opened. The ride
// still comes back, without its note, so that one note never breaks a list.
describe("a note the server cannot open", () => {
  const otherKey = "invented-other-note-key-0123456789abcdefghijk";

  // The same database and sessions, with other note keys.
  const appWithNoteKeys = (keys: string) => world.appWith({ GOOGLE_ALLOWED_SUB: "200000000000000000000", NOTE_KEYS: keys });

  const via = (app: App, t: Turfer, method: Method, url: string, payload?: object) =>
    app.inject({ method, url, headers: t.headers(), ...(payload === undefined ? {} : { payload }) });

  const period = "/v1/rides?from=2026-12-01&to=2026-12-20";
  const listed = async (app: App, t: Turfer) => (await via(app, t, "GET", period)).json<RideAnswer[]>();

  for (const [why, keys] of [
    ["its key version is gone", `2:${otherKey}`],
    ["another key has its version", `1:${otherKey}`],
  ] as const) {
    it(`lists the ride without its note when ${why}, and logs it without the note`, async () => {
      const t = await turfer();
      const noted = await putRide(t, { note: "Ruit stond open in tram" });
      const plain = await putRide(t, { planned_departure: "08:15" });
      const other = appWithNoteKeys(keys);
      const before = logLines.length;

      const rides = await via(other, t, "GET", period);
      expect(rides.statusCode).toBe(200);
      const byId = new Map(rides.json<RideAnswer[]>().map((ride) => [ride.id, ride]));
      expect(byId.get(noted.id)).toMatchObject({ note: null, note_unreadable: true });
      expect(byId.get(plain.id)).toMatchObject({ note: null, note_unreadable: false });

      const changes = await via(other, t, "GET", "/v1/changes?since=0");
      expect(changes.statusCode).toBe(200);
      const changed = changes.json<{ rides: RideAnswer[] }>().rides.find((ride) => ride.id === noted.id);
      expect(changed).toMatchObject({ note: null, note_unreadable: true });

      const logged = logLines.slice(before).join("\n");
      expect(logged).toContain(noted.id);
      expect(logged).toContain("note_unreadable");
      expect(logged).not.toContain("$ba$");
      expect(logged).not.toContain("Ruit stond open");
    });
  }

  it("keeps the note when a device writes the ride without one, so that the right key still opens it", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t, { note: "Ruit stond open in tram" });
    const other = appWithNoteKeys(`2:${otherKey}`);

    const changed = await via(other, t, "PUT", `/v1/rides/${id}`, rideBody({ vehicle_number: "4021", base_version: ride.version }));
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ vehicle_number: "4021", note: null, note_unreadable: true });

    const original = (await listed(t.app, t)).find((r) => r.id === id);
    expect(original).toMatchObject({ vehicle_number: "4021", note: "Ruit stond open in tram", note_unreadable: false });
  });

  it("replaces it with a new note, sealed with the key that writes", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t, { note: "Ruit stond open in tram" });
    const other = appWithNoteKeys(`2:${otherKey}`);

    const renewed = await via(other, t, "PUT", `/v1/rides/${id}`, rideBody({ note: "Nieuwe notitie", base_version: ride.version }));
    expect(renewed.json()).toMatchObject({ note: "Nieuwe notitie", note_unreadable: false });
    const stored = await env.owner.query<{ note: string }>("select note from app.ride where id = $1", [id]);
    expect(stored.rows[0]?.note).toMatch(/^\$ba\$2\$/);
  });

  // Wiping takes the note for good, also one this server cannot open: a
  // ride brought back holds only what its device sends again.
  it("still lets the ride be wiped and brought back, without the note it could not open", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t, { note: "Ruit stond open in tram" });
    const other = appWithNoteKeys(`2:${otherKey}`);

    const wiped = await via(other, t, "DELETE", `/v1/rides/${id}?base_version=${String(ride.version)}`);
    expect(wiped.statusCode).toBe(200);
    expect(wiped.json()).toEqual({ id, version: ride.version + 1, deleted: true });
    const back = await via(other, t, "PUT", `/v1/rides/${id}`, rideBody({ base_version: wiped.json<RideAnswer>().version }));
    expect(back.json()).toMatchObject({ deleted: false, note: null, note_unreadable: false });
    expect((await listed(t.app, t)).find((r) => r.id === id)).toMatchObject({ note: null });
  });
});

describe("changes since a cursor", () => {
  it("gives every change of the profile once, wiped rides as tombstones, with a cursor for the next time", async () => {
    const t = await turfer();
    const start = (await t.call("GET", "/v1/changes?since=0")).json<{ cursor: number }>();
    const kept = await putRide(t);
    const wiped = await putRide(t);
    await t.call("DELETE", `/v1/rides/${wiped.id}?base_version=${String(wiped.ride.version)}`);
    await t.call("PUT", `/v1/line-colors/${line}`, { color: "#0090D7", base_version: 0 });
    const pass = randomUUID();
    await t.call("PUT", `/v1/wallet/${pass}`, passBody());

    const changes = (await t.call("GET", `/v1/changes?since=${String(start.cursor)}`)).json<{
      cursor: number;
      me: unknown;
      rides: RideAnswer[];
      line_colors: { line_id: string }[];
      wallet: { id: string }[];
    }>();
    expect(changes.rides.map((r) => [r.id, r.deleted]).sort()).toEqual([[kept.id, false], [wiped.id, true]].sort());
    expect(changes.line_colors.map((c) => c.line_id)).toEqual([line]);
    expect(changes.wallet.map((w) => w.id)).toEqual([pass]);
    expect(changes.me).toBeNull();
    expect(changes.cursor).toBeGreaterThan(start.cursor);

    const none = (await t.call("GET", `/v1/changes?since=${String(changes.cursor)}`)).json<unknown>();
    expect(none).toEqual({
      cursor: changes.cursor,
      me: null,
      rides: [],
      line_colors: [],
      wallet: [],
      lines: [],
      stops: [],
      routes: [],
      segments: [],
      age_groups: [],
    });
  });

  // Review of phase 3: "wipe" wiped nothing. The note came back with every
  // full sync, to every device, and stayed in the database.
  it("gives a wiped ride as its tombstone, and keeps neither its note nor its vehicle number", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t, { note: "B-test", vehicle_number: "4021" });

    const wiped = await t.call("DELETE", `/v1/rides/${id}?base_version=${String(ride.version)}`);

    const tombstone = { id, version: ride.version + 1, deleted: true };
    expect(wiped.json()).toEqual(tombstone);
    expect((await t.call("GET", "/v1/changes?since=0")).json()).toMatchObject({ rides: [tombstone] });
    const stored = await env.owner.query("select note, vehicle_number, deleted_at is not null as wiped from app.ride where id = $1", [id]);
    expect(stored.rows).toEqual([{ note: null, vehicle_number: null, wiped: true }]);
    // Wiping again gives the same tombstone.
    expect((await t.call("DELETE", `/v1/rides/${id}?base_version=${String(ride.version)}`)).json()).toEqual(tombstone);
  });

  // An undo writes the ride as its device had it, on the version of the
  // tombstone: the server has nothing left to give back.
  it("lets a wiped ride come back whole from what its device sends", async () => {
    const t = await turfer();
    const { id, ride } = await putRide(t, { note: "B-test", vehicle_number: "4021" });
    const tombstone = (await t.call("DELETE", `/v1/rides/${id}?base_version=${String(ride.version)}`)).json<RideAnswer>();

    const back = await putRide(t, { note: "B-test", vehicle_number: "4021", base_version: tombstone.version }, id);

    expect(back.ride).toMatchObject({ id, note: "B-test", vehicle_number: "4021", deleted: false });
  });

  // A ride keeps the pass it was logged with, also once the pass is wiped,
  // and shows its name: such a pass comes whole. Once no ride that lives
  // names it, a device that reads everything gets only its tombstone.
  it("gives a wiped pass whole while a ride that lives names it", async () => {
    const t = await turfer();
    const pass = randomUUID();
    const made = (await t.call("PUT", `/v1/wallet/${pass}`, passBody({ name: "B-pas" }))).json<RideAnswer>();
    const { id, ride } = await putRide(t, { wallet_item_id: pass });

    const wiped = (await t.call("DELETE", `/v1/wallet/${pass}?base_version=${String(made.version)}`)).json<RideAnswer>();

    expect(wiped).toMatchObject({ id: pass, name: "B-pas", deleted: true });
    expect((await t.call("GET", "/v1/changes?since=0")).json()).toMatchObject({ wallet: [wiped] });
    await t.call("DELETE", `/v1/rides/${id}?base_version=${String(ride.version)}`);
    const bare = (await t.call("GET", "/v1/changes?since=0")).json<{ wallet: RideAnswer[] }>().wallet;
    expect(bare).toEqual([{ id: pass, version: expect.any(Number) as number, deleted: true }]);
    expect(JSON.stringify((await t.call("GET", "/v1/changes?since=0")).json())).not.toContain("B-pas");
  });

  // Codex on #77: that form changes with a write of a ride, not of the pass.
  // A device that reads only what changed hears of it all the same: each
  // write or wipe of a ride that names a wiped pass gives the pass a new
  // version, whole while a live ride names it, a tombstone once none does.
  it("gives a wiped pass a new version when the rides that name it change, so that a device reading only what changed hears of it", async () => {
    const t = await turfer();
    const pass = randomUUID();
    const made = (await t.call("PUT", `/v1/wallet/${pass}`, passBody({ name: "B-pas" }))).json<RideAnswer>();
    const { id, ride } = await putRide(t, { wallet_item_id: pass });
    await t.call("DELETE", `/v1/wallet/${pass}?base_version=${String(made.version)}`);
    const cursorNow = async () => (await t.call("GET", "/v1/changes?since=0")).json<{ cursor: number }>().cursor;
    const since = async (cursor: number) => (await t.call("GET", `/v1/changes?since=${String(cursor)}`)).json<{ wallet: RideAnswer[] }>().wallet;

    let cursor = await cursorNow();
    const gone = (await t.call("DELETE", `/v1/rides/${id}?base_version=${String(ride.version)}`)).json<RideAnswer>();
    const first = await since(cursor);
    expect(first).toEqual([{ id: pass, version: expect.any(Number) as number, deleted: true }]);
    expect(first[0]!.version).toBeGreaterThan(gone.version);

    cursor = await cursorNow();
    const back = (await putRide(t, { wallet_item_id: pass, base_version: gone.version }, id)).ride;
    const second = await since(cursor);
    expect(second).toMatchObject([{ id: pass, name: "B-pas", deleted: true }]);
    expect(second[0]!.version).toBeGreaterThan(back.version);

    cursor = await cursorNow();
    await putRide(t, { wallet_item_id: null, base_version: back.version }, id);
    expect(await since(cursor)).toEqual([{ id: pass, version: expect.any(Number) as number, deleted: true }]);
  });

  it("brings a changed theme to the other devices", async () => {
    const t = await turfer();
    const start = (await t.call("GET", "/v1/changes?since=0")).json<{ cursor: number; me: { version: number } }>();
    await t.call("PUT", "/v1/me", { theme: "light", base_version: start.me.version });

    expect((await t.call("GET", `/v1/changes?since=${String(start.cursor)}`)).json()).toMatchObject({ me: { theme: "light" } });
  });

  idorSuite("listChanges", async () => {
    const a = await turfer();
    const b = await turfer();
    const mine = await putRide(a);
    const pass = randomUUID();
    await a.call("PUT", `/v1/wallet/${pass}`, passBody());
    await putRide(b);
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "GET", url: "/v1/changes?since=0" },
      ownerMarks: [mine.id, pass],
    } satisfies IdorSetup;
  });
});

describe("line colours", () => {
  it("are kept per line, changed in place and wiped as a tombstone; one row per line, ever", async () => {
    const t = await turfer();
    const first = (await t.call("PUT", `/v1/line-colors/${line}`, { color: "#E40521", base_version: 0 })).json<{ version: number }>();
    const changed = await t.call("PUT", `/v1/line-colors/${line}`, { color: "#19A070", base_version: first.version });
    const wiped = await t.call("DELETE", `/v1/line-colors/${line}?base_version=${String(changed.json<{ version: number }>().version)}`);
    const back = await t.call("PUT", `/v1/line-colors/${line}`, { color: "#FFD800", base_version: wiped.json<{ version: number }>().version });

    expect(changed.json()).toMatchObject({ line_id: line, color: "#19A070", deleted: false });
    expect(wiped.json()).toMatchObject({ line_id: line, deleted: true });
    expect(back.json()).toMatchObject({ line_id: line, color: "#FFD800", deleted: false });
    expect((await t.call("GET", "/v1/line-colors")).json()).toEqual([back.json()]);
    const rows = await env.owner.query<{ n: number }>("select count(*)::int as n from app.line_color where profile_id = $1", [t.profileId]);
    expect(rows.rows[0]?.n).toBe(1);
  });

  it("refuse a colour from a device with an older version", async () => {
    const t = await turfer();
    const first = (await t.call("PUT", `/v1/line-colors/${line}`, { color: "#E40521", base_version: 0 })).json<{ version: number }>();
    await t.call("PUT", `/v1/line-colors/${line}`, { color: "#19A070", base_version: first.version });

    expect(codeOf(await t.call("PUT", `/v1/line-colors/${line}`, { color: "#0056A4", base_version: first.version }))).toEqual([
      409,
      "version_conflict",
    ]);
  });

  // A line of A's own, which B cannot see.
  async function bareLine(owner: Turfer) {
    const id = randomUUID();
    await env.as(owner.profileId, (q) =>
      q(`insert into app.line (id, profile_id, public_number, mode) values ($1, $2, '77', 'tram')`, [id, owner.profileId]),
    );
    return id;
  }

  async function privateLine(owner: Turfer) {
    const id = await bareLine(owner);
    const color = (await owner.call("PUT", `/v1/line-colors/${id}`, { color: "#F2A24F", base_version: 0 })).json<{ version: number }>();
    return { id, version: color.version };
  }

  idorSuite("listLineColors", async () => {
    const a = await turfer();
    const b = await turfer();
    const own = await privateLine(a);
    await b.call("PUT", `/v1/line-colors/${line}`, { color: "#E40521", base_version: 0 });
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "GET", url: "/v1/line-colors" },
      ownerMarks: [own.id],
    } satisfies IdorSetup;
  });

  idorSuite("putLineColor", async () => {
    const a = await turfer();
    const b = await turfer();
    const own = await privateLine(a);
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "PUT", url: `/v1/line-colors/${own.id}`, payload: { color: "#0090D7", base_version: own.version } },
      read: { method: "GET", url: "/v1/line-colors" },
    } satisfies IdorSetup;
  });

  // A first colour for a line that is A's own: the database refuses B the
  // reference, and B hears the same as for a line that does not exist.
  idorSuite("putLineColor", async () => {
    const a = await turfer();
    const b = await turfer();
    const id = await bareLine(a);
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "PUT", url: `/v1/line-colors/${id}`, payload: { color: "#0090D7", base_version: 0 } },
      read: { method: "GET", url: "/v1/line-colors" },
    } satisfies IdorSetup;
  });

  idorSuite("deleteLineColor", async () => {
    const a = await turfer();
    const b = await turfer();
    const own = await privateLine(a);
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "DELETE", url: `/v1/line-colors/${own.id}?base_version=${String(own.version)}` },
      read: { method: "GET", url: "/v1/line-colors" },
    } satisfies IdorSetup;
  });
});

describe("the wallet", () => {
  it("holds passes of one's own, several if need be; a ride without a pass is a single ticket", async () => {
    const t = await turfer();
    const winter = randomUUID();
    const spring = randomUUID();
    const first = await t.call("PUT", `/v1/wallet/${winter}`, passBody());
    await t.call("PUT", `/v1/wallet/${spring}`, passBody({ name: "Lentepas", first_day: "2027-03-01", last_day: "2027-03-31", price_cents: 2500 }));
    const ride = await putRide(t, { wallet_item_id: winter });

    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({
      ...passBody(),
      base_version: undefined,
      id: winter,
      kind: "own",
      version: expect.any(Number) as number,
      deleted: false,
    });
    expect((await t.call("GET", "/v1/wallet")).json<{ id: string }[]>().map((item) => item.id)).toEqual([winter, spring]);
    expect(ride.ride["wallet_item_id"]).toBe(winter);
    expect((await putRide(t)).ride["wallet_item_id"]).toBeNull();
  });

  it("changes a pass with its version, and wipes it as a tombstone", async () => {
    const t = await turfer();
    const id = randomUUID();
    const made = (await t.call("PUT", `/v1/wallet/${id}`, passBody())).json<{ version: number }>();
    const changed = await t.call("PUT", `/v1/wallet/${id}`, passBody({ minimum_rides: 12, base_version: made.version }));

    expect(codeOf(await t.call("PUT", `/v1/wallet/${id}`, passBody({ minimum_rides: 14, base_version: made.version })))).toEqual([
      409,
      "version_conflict",
    ]);
    const version = changed.json<{ version: number }>().version;
    const wiped = await t.call("DELETE", `/v1/wallet/${id}?base_version=${String(version)}`);
    // No ride names the pass: only its tombstone.
    expect(wiped.json()).toEqual({ id, version: version + 1, deleted: true });
    expect((await t.call("GET", "/v1/wallet")).json()).toEqual([]);
  });

  idorSuite("listWallet", async () => {
    const a = await turfer();
    const b = await turfer();
    const pass = randomUUID();
    await a.call("PUT", `/v1/wallet/${pass}`, passBody());
    await b.call("PUT", `/v1/wallet/${randomUUID()}`, passBody());
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "GET", url: "/v1/wallet" },
      ownerMarks: [pass],
    } satisfies IdorSetup;
  });

  idorSuite("putWalletItem", async () => {
    const a = await turfer();
    const b = await turfer();
    const pass = randomUUID();
    const made = (await a.call("PUT", `/v1/wallet/${pass}`, passBody())).json<{ version: number }>();
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "PUT", url: `/v1/wallet/${pass}`, payload: passBody({ price_cents: 1, base_version: made.version }) },
      read: { method: "GET", url: "/v1/wallet" },
    } satisfies IdorSetup;
  });

  idorSuite("deleteWalletItem", async () => {
    const a = await turfer();
    const b = await turfer();
    const pass = randomUUID();
    const made = (await a.call("PUT", `/v1/wallet/${pass}`, passBody())).json<{ version: number }>();
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "DELETE", url: `/v1/wallet/${pass}?base_version=${String(made.version)}` },
      read: { method: "GET", url: "/v1/wallet" },
    } satisfies IdorSetup;
  });
});

// Done when: the app's database user cannot create or drop tables. Plus:
// each role sees only its own part of the database.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Env, freshDatabase, outcome } from "./harness.ts";

describe("database roles", () => {
  let env: Env;
  let profile: string;
  let ride: string;

  beforeAll(async () => {
    env = await freshDatabase();
    profile = await env.createProfile();
    const { line, stops } = await env.catalogue();
    ride = randomUUID();
    await env.as(profile, (q) =>
      q(`insert into app.ride (id, profile_id, service_date, line_id, from_stop_id, to_stop_id)
         values ($1, $2, '2026-12-14', $3, $4, $5)`, [ride, profile, line, stops[0], stops[1]]),
    );
  });
  afterAll(() => env.drop());

  const as = (role: "turfer_app" | "turfer_auth" | "turfer_backup", text: string) => () =>
    env.pool(role).query(text);

  it.each([
    ["create a table in app", "create table app.x (id int)"],
    ["create a table in public", "create table public.x (id int)"],
    ["create a temporary table", "create temporary table x (id int)"],
    ["create a schema", "create schema x"],
    ["create a function", "create function app.f() returns int language sql as 'select 1'"],
    ["drop a table", "drop table app.ride"],
    ["empty a table", "truncate app.ride"],
    ["add a column", "alter table app.ride add column x int"],
    ["switch off row security", "alter table app.ride disable row level security"],
    ["add an index", "create index x on app.ride (note)"],
    ["become the owner", "set role turfer_migrate"],
    ["read the migration bookkeeping", "select * from migration.kysely_migration"],
  ])("the app cannot %s", async (_what, statement) => {
    expect(await outcome(as("turfer_app", statement))).toMatch(/^42501 /);
  });

  it("the app cannot hard-delete a ride or change a Turf booking", async () => {
    const tries = [
      () => env.as(profile, (q) => q(`delete from app.ride where id = $1`, [ride])),
      () => env.as(profile, (q) => q(`update app.turf_transaction set amount = 1000`)),
      () => env.as(profile, (q) => q(`delete from app.turf_transaction`)),
    ];
    for (const attempt of tries) expect(await outcome(attempt)).toMatch(/^42501 /);
  });

  // A clock set back would hand out numbers a device has already passed, and
  // that device would miss changes. Only the stamp trigger moves it forward.
  it("the app reads its sync clock but cannot set or advance it", async () => {
    const before = await env.as(profile, (q) => q("select last_version from app.sync_clock"));
    expect(before.rows[0]?.last_version).toBeGreaterThan(0);
    const tries = [
      () => env.as(profile, (q) => q("update app.sync_clock set last_version = 0")),
      () => env.as(profile, (q) => q("insert into app.sync_clock (profile_id, last_version) values ($1, 0)", [profile])),
      () => env.as(profile, (q) => q("select app.next_version($1)", [profile])),
    ];
    for (const attempt of tries) expect(await outcome(attempt)).toMatch(/^42501 /);
    const after = await env.as(profile, (q) => q("select last_version from app.sync_clock"));
    expect(after.rows[0]?.last_version).toBe(before.rows[0]?.last_version);
  });

  it("the app cannot read the auth tables: password hashes, sessions, TOTP secrets", async () => {
    for (const table of ['"user"', "account", "session", '"twoFactor"', "verification"]) {
      expect(await outcome(as("turfer_app", `select * from auth.${table}`))).toMatch(/^42501 /);
    }
  });

  it("the auth role cannot read rides or profiles", async () => {
    expect(await outcome(as("turfer_auth", "select * from app.ride"))).toMatch(/^42501 /);
    expect(await outcome(as("turfer_auth", "select * from app.profile"))).toMatch(/^42501 /);
  });

  it("the backup role reads every row, past row security, and writes nothing", async () => {
    const seen = await env.pool("turfer_backup").query<{ id: string }>("select id from app.ride");
    expect(seen.rows.map((r) => r.id)).toContain(ride);
    const users = await env.pool("turfer_backup").query<{ n: number }>(`select count(*)::int as n from auth."user"`);
    expect(users.rows[0]?.n).toBeGreaterThan(0);
    expect(await outcome(as("turfer_backup", "update app.ride set detour = true"))).toMatch(/^42501 /);
    expect(await outcome(as("turfer_backup", "create table app.x (id int)"))).toMatch(/^42501 /);
  });

  it("every role's clock is UTC: a Brussels day is always asked for on purpose", async () => {
    for (const role of ["turfer_app", "turfer_auth", "turfer_backup"] as const) {
      const r = await env.pool(role).query<{ TimeZone: string }>("show timezone");
      expect({ role, zone: r.rows[0]?.TimeZone }).toEqual({ role, zone: "UTC" });
    }
  });
});

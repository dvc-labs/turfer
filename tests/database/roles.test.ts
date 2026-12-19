// Done when: the app's database user cannot create or drop tables. Plus:
// each role sees only its own part of the database.
import { randomUUID } from "node:crypto";
import pg from "pg";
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
    ["read when the migrations ran", 'select "timestamp" from migration.kysely_migration'],
    ["read the migration lock", "select * from migration.kysely_migration_lock"],
    ["add a migration to the bookkeeping", "insert into migration.kysely_migration (name, \"timestamp\") values ('9999_x', 'now')"],
    ["rename a migration in the bookkeeping", "update migration.kysely_migration set name = '9999_x'"],
    ["remove a migration from the bookkeeping", "delete from migration.kysely_migration"],
    ["take the migration lock", "update migration.kysely_migration_lock set is_locked = 1"],
  ])("the app cannot %s", async (_what, statement) => {
    expect(await outcome(as("turfer_app", statement))).toMatch(/^42501 /);
  });

  // The app checks at its start that the database has exactly the
  // migrations of its own version (step 2.7b). The names are all it needs.
  it("the app reads the names of the migrations that ran, and nothing more", async () => {
    const { rows } = await env.pool("turfer_app").query<{ name: string }>(
      "select name from migration.kysely_migration order by name",
    );
    const all = await env.owner.query<{ name: string }>(
      "select name from migration.kysely_migration order by name",
    );

    expect(rows.map((row) => row.name)).toEqual(all.rows.map((row) => row.name));
    expect(rows.map((row) => row.name)).toContain("0010_app_reads_migrations");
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

  // pg_read_all_data would also open the catalogue of roles, with the hash
  // of every password. The backup needs the data of Turfer only.
  it("the backup role cannot read the password hashes of the roles", async () => {
    expect(await outcome(as("turfer_backup", "select rolpassword from pg_authid"))).toMatch(/^42501 /);
    expect(await outcome(as("turfer_backup", "select passwd from pg_shadow"))).toMatch(/^42501 /);
    const member = await env.owner.query<{ member: boolean }>(
      `select pg_has_role('turfer_backup', 'pg_read_all_data', 'member') as member`,
    );
    expect(member.rows[0]?.member).toBe(false);
  });

  // pg_dump fails on a large object it may not read, so one of them would
  // break every backup from then on.
  it.each(["turfer_app", "turfer_auth", "turfer_backup", "turfer_migrate"] as const)(
    "%s cannot make a large object",
    async (role) => {
      for (const statement of ["select lo_create(0)", "select lo_creat(-1)", "select lo_from_bytea(0, '\\x00')"]) {
        expect(await outcome(() => env.pool(role).query(statement))).toMatch(/^42501 /);
      }
    },
  );

  it.each(["turfer_app", "turfer_auth", "turfer_backup", "turfer_migrate"] as const)(
    "%s cannot connect to the database postgres",
    async (role) => {
      const url = new URL(env.url(role));
      url.pathname = "/postgres";
      const client = new pg.Client({ connectionString: url.toString() });

      expect(await outcome(() => client.connect())).toMatch(/^42501 /);
      await client.end().catch(() => undefined);
    },
  );

  // Postgres lets everyone run a new function unless that is taken away. A
  // function that runs as its owner would then be a way to write for any
  // role that can reach the schema, such as the backup role.
  it("lets nobody run a function in app without a grant of its own", async () => {
    const open = await env.owner.query<{ name: string }>(
      `select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'app' and has_function_privilege('public', p.oid, 'execute') order by 1`,
    );

    expect(open.rows.map((row) => row.name)).toEqual([]);
  });

  it("the backup role cannot write through a function that runs as its owner", async () => {
    const inviter = await env.createProfile();
    await env.as(inviter, (q) => q("insert into app.referral_code (profile_id, code) values ($1, 'ABCDEF')", [inviter]));
    const invitee = await env.createProfile();

    const attempt = async () => {
      const client = await env.pool("turfer_backup").connect();
      try {
        await client.query("select set_config('app.profile_id', $1, false)", [invitee]);
        await client.query("select app.redeem_referral('abcdef')");
      } finally {
        await client.query("reset app.profile_id");
        client.release();
      }
    };

    expect(await outcome(attempt)).toMatch(/^42501 /);
    const written = await env.owner.query("select 1 from app.referral where invitee_profile_id = $1", [invitee]);
    expect(written.rowCount).toBe(0);
  });

  it("a function that is added later starts without a right for everyone", async () => {
    await env.pool("turfer_migrate").query("create function app.invented() returns int language sql as 'select 1'");
    try {
      const open = await env.owner.query<{ open: boolean }>(
        `select has_function_privilege('public', 'app.invented()', 'execute') as open`,
      );

      expect(open.rows[0]?.open).toBe(false);
      expect(await outcome(as("turfer_backup", "select app.invented()"))).toMatch(/^42501 /);
    } finally {
      await env.pool("turfer_migrate").query("drop function app.invented()");
    }
  });

  it("every role's clock is UTC: a Brussels day is always asked for on purpose", async () => {
    for (const role of ["turfer_app", "turfer_auth", "turfer_backup"] as const) {
      const r = await env.pool(role).query<{ TimeZone: string }>("show timezone");
      expect({ role, zone: r.rows[0]?.TimeZone }).toEqual({ role, zone: "UTC" });
    }
  });
});

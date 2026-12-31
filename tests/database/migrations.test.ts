// Done when: the migrations run up and back down on an empty database.
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrateDownAll, migrateDownOne, migrateUp, sqlFileProvider } from "../../apps/server/src/db/migrate.ts";
import { type Env, freshDatabase, outcome } from "./harness.ts";

const ours = ["app", "auth", "ext"];

// Everything a migration can create or grant in Turfer's schemas, as text.
async function snapshot(env: Env) {
  const q = async (text: string) =>
    (await env.owner.query(text, [ours])).rows.map((r) => JSON.stringify(r)).sort();
  return {
    schemas: await q(`select nspname, nspacl::text from pg_namespace where nspname = any($1)`),
    columns: await q(`select table_schema, table_name, column_name, data_type, is_nullable, column_default
      from information_schema.columns where table_schema = any($1)`),
    constraints: await q(`select conrelid::regclass::text, conname, pg_get_constraintdef(oid) from pg_constraint
      where connamespace = any (select oid from pg_namespace where nspname = any($1))`),
    indexes: await q(`select schemaname, indexname, indexdef from pg_indexes where schemaname = any($1)`),
    policies: await q(`select schemaname, tablename, policyname, cmd, roles::text, qual, with_check from pg_policies
      where schemaname = any($1)`),
    security: await q(`select c.oid::regclass::text, relrowsecurity, relforcerowsecurity, relacl::text from pg_class c
      join pg_namespace n on n.oid = c.relnamespace where nspname = any($1) and relkind in ('r', 'p', 'v')`),
    functions: await q(`select p.oid::regprocedure::text, prosecdef, proacl::text, md5(prosrc) from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace where nspname = any($1) and nspname <> 'ext'`),
    triggers: await q(`select tgrelid::regclass::text, tgname, pg_get_triggerdef(oid) from pg_trigger
      where not tgisinternal and tgrelid in (select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where nspname = any($1))`),
    extensions: await q(`select extname, extnamespace::regnamespace::text from pg_extension
      where extname <> 'plpgsql' and $1::text[] is not null`),
    defaultPrivileges: await q(`select defaclrole::regrole::text, defaclnamespace::regnamespace::text, defaclacl::text
      from pg_default_acl where $1::text[] is not null`),
  };
}

describe("migrations", () => {
  let env: Env;
  beforeAll(async () => {
    env = await freshDatabase({ migrate: false });
  });
  afterAll(() => env.drop());

  it("come in pairs: every step up has its way back, and nothing else is in the folder", async () => {
    const files = await readdir(new URL("../../apps/server/src/db/migrations/", import.meta.url));
    const ups = files.filter((f) => f.endsWith(".up.sql")).map((f) => f.slice(0, -".up.sql".length));
    expect(ups.length).toBeGreaterThanOrEqual(6);
    expect(files.sort()).toEqual(ups.flatMap((name) => [`${name}.down.sql`, `${name}.up.sql`]).sort());
    for (const name of ups) expect(name).toMatch(/^\d{4}_[a-z_]+$/);
    expect(Object.keys(await sqlFileProvider.getMigrations())).toEqual(ups.sort());
  });

  it("run up, all the way down and up again on an empty database, ending in the same schema", async () => {
    const before = await snapshot(env);
    await migrateUp(env.db("turfer_migrate"));
    const first = await snapshot(env);
    expect(first.columns.length).toBeGreaterThan(100);

    await migrateDownAll(env.db("turfer_migrate"));
    expect(await snapshot(env)).toEqual(before);

    await migrateUp(env.db("turfer_migrate"));
    expect(await snapshot(env)).toEqual(first);
  });

  it("go down one step at a time, each step leaving a schema to go up from", async () => {
    const steps = Object.keys(await sqlFileProvider.getMigrations()).length;
    for (let i = 0; i < steps; i++) await migrateDownOne(env.db("turfer_migrate"));
    const left = await env.owner.query<{ n: number }>(
      `select count(*)::int as n from pg_namespace where nspname = any($1)`,
      [ours],
    );
    expect(left.rows[0]?.n).toBe(0);
    await migrateUp(env.db("turfer_migrate"));
  });

  // Going back before 0013 leaves a list without Dark (OLED): an account
  // that chose it gets the dark theme, never a value the older app refuses.
  it("put an account on the dark theme when Dark (OLED) is taken back", async () => {
    const names = Object.keys(await sqlFileProvider.getMigrations()).sort();
    const fresh = await freshDatabase();
    try {
      const profile = await fresh.createProfile();
      await fresh.owner.query("update app.profile set theme = 'oled' where id = $1", [profile]);
      for (let i = names.indexOf("0013_oled_theme"); i < names.length; i++) await migrateDownOne(fresh.db("turfer_migrate"));
      const theme = async () => (await fresh.owner.query<{ theme: string }>("select theme from app.profile where id = $1", [profile])).rows[0]?.theme;

      expect(names).toContain("0013_oled_theme");
      expect(await theme()).toBe("dark");
      expect(await outcome(() => fresh.owner.query("update app.profile set theme = 'oled' where id = $1", [profile]))).toMatch(
        /^23514 .*profile_theme_check/,
      );
    } finally {
      await fresh.drop();
    }
  });

  it("stop with an error and change nothing when one step fails", async () => {
    // Back to before 0007_settings, which creates app.setting.
    const names = Object.keys(await sqlFileProvider.getMigrations());
    for (let i = names.indexOf("0007_settings"); i < names.length; i++) await migrateDownOne(env.db("turfer_migrate"));
    const before = await snapshot(env);
    // That step finds its table already there, so the run fails halfway.
    await env.owner.query("create table app.setting (id int)");
    try {
      await expect(migrateUp(env.db("turfer_migrate"))).rejects.toThrow();
      await env.owner.query("drop table app.setting");
      expect(await snapshot(env)).toEqual(before);
    } finally {
      await env.owner.query("drop table if exists app.setting");
    }
    await migrateUp(env.db("turfer_migrate"));
  });

  // A reward made under 0006 has no name and no order. 0014 gives it its
  // code as its Dutch name and an order after the start content, keeps its
  // id and rule, and adds the start rewards beside it; one with the code of
  // a start reward keeps its own rule.
  it("give a reward that was there before 0014 a name and an order", async () => {
    const names = Object.keys(await sqlFileProvider.getMigrations()).sort();
    const fresh = await freshDatabase();
    try {
      for (let i = names.indexOf("0014_reward_texts"); i < names.length; i++) await migrateDownOne(fresh.db("turfer_migrate"));
      const before = await fresh.owner.query<{ id: string }>(
        `insert into app.reward (code, turfs, rule) values ('night_owl', 5, '{"type": "ride_count", "rides": 3}'),
          ('transfer', 2, '{"type": "transfer", "within_minutes": 30}'), ('untyped', 1, '{}'), ('text_rule', 1, '"weekend"') returning id`,
      );
      // One of them was earned: it must keep its id, so the earning stays.
      const profile = await fresh.createProfile();
      await fresh.owner.query("insert into app.reward_earned (profile_id, reward_id) values ($1, $2)", [profile, before.rows[2]?.id]);
      await migrateUp(fresh.db("turfer_migrate"));
      const { rows } = await fresh.owner.query<{ id: string; code: string; name: unknown; sort_order: number; rule: unknown }>(
        "select id, code, name, sort_order, rule from app.reward order by sort_order, code",
      );

      expect(names).toContain("0014_reward_texts");
      expect(rows).toHaveLength(14);
      const owl = rows.find((row) => row.code === "night_owl");
      expect(owl).toMatchObject({ id: before.rows[0]?.id, name: { nl: "night_owl" }, rule: { type: "ride_count", rides: 3 } });
      expect(owl?.sort_order).toBeGreaterThan(11);
      expect(rows.find((row) => row.code === "transfer")).toMatchObject({ id: before.rows[1]?.id, rule: { type: "transfer", within_minutes: 30 } });
      // A rule that names no type cannot be read by Turfer: the reward is
      // switched off, with its old rule kept inside, and stays earned.
      const switchedOff = await fresh.owner.query<{ code: string; active: boolean; rule: unknown }>(
        "select code, active, rule from app.reward where code in ('untyped', 'text_rule') order by code",
      );
      expect(switchedOff.rows).toEqual([
        { code: "text_rule", active: false, rule: { type: "unknown", was: "weekend", was_active: true } },
        { code: "untyped", active: false, rule: { type: "unknown", was: {}, was_active: true } },
      ]);
      expect((await fresh.owner.query("select 1 from app.reward_earned where reward_id = $1", [before.rows[2]?.id])).rowCount).toBe(1);

      // Back down: the start rewards go, also one whose name the admin
      // changed, and every reward that was there before comes back as it
      // was, with its id, rule and Turfs.
      await fresh.owner.query(`update app.reward set name = '{"nl": "Eerste rit"}' where code = 'first_stop'`);
      for (let i = names.indexOf("0014_reward_texts"); i < names.length; i++) await migrateDownOne(fresh.db("turfer_migrate"));
      const back = await fresh.owner.query<{ id: string; code: string; turfs: number; rule: unknown; active: boolean }>(
        "select id, code, turfs, rule, active from app.reward order by code",
      );
      expect(back.rows).toEqual([
        { id: before.rows[0]?.id, code: "night_owl", turfs: 5, rule: { type: "ride_count", rides: 3 }, active: true },
        { id: before.rows[3]?.id, code: "text_rule", turfs: 1, rule: "weekend", active: true },
        { id: before.rows[1]?.id, code: "transfer", turfs: 2, rule: { type: "transfer", within_minutes: 30 }, active: true },
        { id: before.rows[2]?.id, code: "untyped", turfs: 1, rule: {}, active: true },
      ]);
    } finally {
      await fresh.drop();
    }
  });

  // A ride wiped before 0015 loses its note and the number of its vehicle,
  // as a ride wiped since does; a ride that lives keeps both. The version of
  // the wiped ride moves on, so every device hears of its tombstone again.
  it("clear the note and the vehicle number of a ride that was wiped before 0015", async () => {
    const names = Object.keys(await sqlFileProvider.getMigrations()).sort();
    const fresh = await freshDatabase();
    try {
      for (let i = names.indexOf("0015_wiped_ride_keeps_no_text"); i < names.length; i++) await migrateDownOne(fresh.db("turfer_migrate"));
      const profile = await fresh.createProfile();
      const { line, stops } = await fresh.catalogue();
      const [wiped, kept] = [randomUUID(), randomUUID()];
      await fresh.as(profile, async (q) => {
        for (const [id, departure] of [[wiped, "07:42"], [kept, "08:10"]]) {
          await q(
            `insert into app.ride (id, profile_id, service_date, line_id, from_stop_id, to_stop_id, planned_departure, note, vehicle_number)
              values ($1, $2, '2026-12-14', $3, $4, $5, $6, 'sealed note', '4711')`,
            [id, profile, line, stops[0], stops[1], departure],
          );
        }
        await q("update app.ride set deleted_at = now() where id = $1", [wiped]);
      });
      const version = async (id: string) =>
        (await fresh.owner.query<{ version: number }>("select version from app.ride where id = $1", [id])).rows[0]?.version;
      const wipedAt = await version(wiped);

      await migrateUp(fresh.db("turfer_migrate"));
      const { rows } = await fresh.owner.query<{ id: string; note: string | null; vehicle_number: string | null }>(
        "select id, note, vehicle_number from app.ride order by planned_departure",
      );

      expect(names).toContain("0015_wiped_ride_keeps_no_text");
      expect(rows).toEqual([
        { id: wiped, note: null, vehicle_number: null },
        { id: kept, note: "sealed note", vehicle_number: "4711" },
      ]);
      expect(await version(wiped)).toBeGreaterThan(wipedAt ?? Infinity);
    } finally {
      await fresh.drop();
    }
  });
  // A session from before 0016 was never asked whether it stays signed in,
  // so it counts as not: at most one day from signing in.
  // The way back of 0017 would drop every recorded agreement to the terms
  // and every invitation, for good: re-applying it brings neither back. So
  // it stops while any is there, as 0014 does for an earned reward, and a
  // repair goes forward (Beslissingen 2026-12-31, on the security
  // architecture of CodeRabbit on turfer#114).
  it.each([
    ["an agreement to the terms", "agreement"],
    ["an invitation", "invitation"],
  ])("keep 0017 and change nothing while %s is recorded", async (_case, kind) => {
    const names = Object.keys(await sqlFileProvider.getMigrations()).sort();
    const fresh = await freshDatabase();
    try {
      // Down to 0017 itself: the next step back is its way back.
      for (let i = names.indexOf("0017_invitations_and_terms") + 1; i < names.length; i++) await migrateDownOne(fresh.db("turfer_migrate"));
      if (kind === "agreement") {
        await fresh.owner.query(
          `insert into auth."user" (id, name, email, "emailVerified", "updatedAt", "profileId", locale, "termsVersion", "termsAcceptedAt")
            values ($1, 'Invented', 'agreed@example.test', true, now(), $2, 'nl', 'concept-2026-12', now())`,
          [randomUUID(), randomUUID()],
        );
      } else {
        await fresh.owner.query(`insert into auth.invitation (address) values ('invited@example.test')`);
      }
      const before = await snapshot(fresh);

      await expect(migrateDownOne(fresh.db("turfer_migrate"))).rejects.toThrow();

      expect(await snapshot(fresh)).toEqual(before);
      const kept = kind === "agreement" ? `select 1 from auth."user" where "termsVersion" is not null` : "select 1 from auth.invitation";
      expect((await fresh.owner.query(kept)).rowCount).toBe(1);
    } finally {
      await fresh.drop();
    }
  });

  it("let 0017 go back while no agreement or invitation is recorded", async () => {
    const names = Object.keys(await sqlFileProvider.getMigrations()).sort();
    const fresh = await freshDatabase();
    try {
      for (let i = names.indexOf("0017_invitations_and_terms"); i < names.length; i++) await migrateDownOne(fresh.db("turfer_migrate"));

      expect((await fresh.owner.query(`select 1 from information_schema.tables where table_schema = 'auth' and table_name = 'invitation'`)).rowCount).toBe(0);
    } finally {
      await fresh.drop();
    }
  });

  it("count a session from before 0016 as one that does not stay signed in", async () => {
    const names = Object.keys(await sqlFileProvider.getMigrations()).sort();
    const fresh = await freshDatabase();
    try {
      for (let i = names.indexOf("0016_session_stays_signed_in"); i < names.length; i++) await migrateDownOne(fresh.db("turfer_migrate"));
      const user = randomUUID();
      await fresh.owner.query(
        `insert into auth."user" (id, name, email, "emailVerified", "updatedAt", "profileId", locale)
          values ($1, 'Invented', 'before@example.test', true, now(), $2, 'nl')`,
        [user, randomUUID()],
      );
      await fresh.owner.query(
        `insert into auth.session (id, "expiresAt", token, "updatedAt", "userId") values ($1, now() + interval '7 days', $2, now(), $3)`,
        [randomUUID(), randomUUID(), user],
      );

      await migrateUp(fresh.db("turfer_migrate"));
      const { rows } = await fresh.owner.query<{ staySignedIn: boolean }>(`select "staySignedIn" from auth.session`);

      expect(names).toContain("0016_session_stays_signed_in");
      expect(rows).toEqual([{ staySignedIn: false }]);
    } finally {
      await fresh.drop();
    }
  });
});

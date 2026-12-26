// What the app finds at its start, as turfer_app against a real database:
// it reads the names of the migrations that ran and compares them with the
// files in its own image.
import { readdir } from "node:fs/promises";
import { Kysely, PostgresDialect } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { migrateDownOne } from "../../apps/server/src/db/migrate.ts";
import { createPool } from "../../apps/server/src/db/postgres.ts";
import { checkDatabase, ownMigrations, startupDatabase } from "../../apps/server/src/db/startup-check.ts";
import { type Env, freshDatabase, quietLog } from "./harness.ts";

const files = async () =>
  (await readdir(new URL("../../apps/server/src/db/migrations/", import.meta.url)))
    .filter((file) => file.endsWith(".up.sql"))
    .map((file) => file.slice(0, -".up.sql".length))
    .sort();

let env: Env | undefined;
afterEach(async () => {
  await env?.drop();
  env = undefined;
});

describe("the start check against the database", () => {
  it("knows the migrations of its own version from the files in the image", async () => {
    expect(await ownMigrations()).toEqual(await files());
  });

  it("finds a database that fits", async () => {
    env = await freshDatabase();

    expect(await checkDatabase(env.db("turfer_app"), await ownMigrations())).toEqual({ kind: "ready" });
  });

  // Before the migration job ran its first migration there is no
  // bookkeeping at all: the app says it cannot read the list, with the code.
  it("finds no list in an empty database", async () => {
    env = await freshDatabase({ migrate: false });

    expect(await checkDatabase(env.db("turfer_app"), await ownMigrations())).toEqual({
      kind: "unlisted",
      reason: "42P01",
    });
  });

  // Without 0010 the app may not read the list, even though the database
  // has every other migration. It must not claim that all of them are missing.
  it("finds no list it may read in a database without 0010", async () => {
    env = await freshDatabase();
    // Back to before 0010, however many migrations came after it.
    const own = await ownMigrations();
    for (let i = own.indexOf("0010_app_reads_migrations"); i < own.length; i++) await migrateDownOne(env.db("turfer_migrate"));

    expect(await checkDatabase(env.db("turfer_app"), own)).toEqual({
      kind: "unlisted",
      reason: "42501",
    });
  });

  // Once the app may read the list, a missing migration is named.
  it("names the migration a readable list lacks", async () => {
    env = await freshDatabase();
    const own = await ownMigrations();

    expect(await checkDatabase(env.db("turfer_app"), [...own, "9999_next"])).toEqual({
      kind: "behind",
      missing: ["9999_next"],
    });
  });

  it("finds a database with a migration it does not know ahead", async () => {
    env = await freshDatabase();
    await env.owner.query(
      `insert into migration.kysely_migration (name, "timestamp") values ('9999_newer', now()::text)`,
    );

    expect(await checkDatabase(env.db("turfer_app"), await ownMigrations())).toEqual({
      kind: "ahead",
      unknown: ["9999_newer"],
    });
  });

  // The app's own connection for this check, as index.ts makes it. Someone
  // who holds a lock on the list must not keep the app waiting for ever: the
  // database itself cuts the query off, and the app tries again.
  it("stops a query that waits for a lock, and finds the database unreachable", async () => {
    env = await freshDatabase();
    const holder = await env.owner.connect();
    const db = startupDatabase(env.url("turfer_app"), quietLog);
    try {
      await holder.query("begin");
      await holder.query("lock table migration.kysely_migration in access exclusive mode");
      const started = Date.now();

      const state = await checkDatabase(db, await ownMigrations());

      expect(state).toEqual({ kind: "unreachable", reason: "57014" });
      expect(Date.now() - started).toBeLessThan(9_000);

      await holder.query("rollback");
      expect(await checkDatabase(db, await ownMigrations())).toEqual({ kind: "ready" });
    } finally {
      await holder.query("rollback").catch(() => undefined);
      holder.release();
      await db.destroy();
    }
  });

  // Only the code of the error: a message about a connection may name the
  // address.
  it("finds a database that does not answer unreachable, and names no address", async () => {
    env = await freshDatabase({ migrate: false });
    const url = new URL(env.url("turfer_app"));
    url.port = "1";
    const db = new Kysely<unknown>({
      dialect: new PostgresDialect({ pool: createPool(url.toString(), quietLog, 1, { connectionTimeoutMillis: 2_000 }) }),
    });
    try {
      const state = await checkDatabase(db, await ownMigrations());

      expect(state).toEqual({ kind: "unreachable", reason: "ECONNREFUSED" });
      expect(JSON.stringify(state)).not.toContain(url.password);
    } finally {
      await db.destroy();
    }
  });
});

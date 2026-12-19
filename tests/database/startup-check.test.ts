// What the app finds at its start, as turfer_app against a real database:
// it reads the names of the migrations that ran and compares them with the
// files in its own image.
import { readdir } from "node:fs/promises";
import { Kysely, PostgresDialect } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { migrateDownOne } from "../../apps/server/src/db/migrate.ts";
import { createPool } from "../../apps/server/src/db/postgres.ts";
import { checkDatabase, ownMigrations } from "../../apps/server/src/db/startup-check.ts";
import { type Env, freshDatabase } from "./harness.ts";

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
  // bookkeeping at all; before 0010 the app may not read it yet. Both mean
  // that the migrations of this version have not run.
  it("finds an empty database behind", async () => {
    env = await freshDatabase({ migrate: false });
    const own = await ownMigrations();

    expect(await checkDatabase(env.db("turfer_app"), own)).toEqual({ kind: "behind", missing: own });
  });

  it("finds a database without the last migration behind", async () => {
    env = await freshDatabase();
    await migrateDownOne(env.db("turfer_migrate"));
    const own = await ownMigrations();

    const state = await checkDatabase(env.db("turfer_app"), own);

    expect(state.kind).toBe("behind");
    expect(state.kind === "behind" && state.missing).toContain(own.at(-1));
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

  // Only the code of the error: a message about a connection may name the
  // address.
  it("finds a database that does not answer unreachable, and names no address", async () => {
    env = await freshDatabase({ migrate: false });
    const url = new URL(env.url("turfer_app"));
    url.port = "1";
    const db = new Kysely<unknown>({
      dialect: new PostgresDialect({ pool: createPool(url.toString(), 1, { connectionTimeoutMillis: 2_000 }) }),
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

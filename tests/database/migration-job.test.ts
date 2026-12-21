// The migration job of compose.migrate.yaml: it migrates as turfer_migrate,
// and a failure leaves the database as it was and ends with an exit code.
// The new app then keeps waiting for its migrations.
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { migrateDownOne } from "../../apps/server/src/db/migrate.ts";
import { type Env, type Role, freshDatabase } from "./harness.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

const migrationNames = async () =>
  (await readdir(new URL("../../apps/server/src/db/migrations/", import.meta.url)))
    .filter((file) => file.endsWith(".up.sql"))
    .map((file) => file.slice(0, -".up.sql".length))
    .sort();

function job(env: Record<string, string>) {
  return new Promise<{ status: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ["apps/server/src/db/run-migrations.ts"], {
      cwd: root,
      env: { PATH: process.env["PATH"] ?? "", ...env },
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, output }));
  });
}

const runAs = (env: Env, role: Role) => job({ MIGRATE_DATABASE_URL: env.url(role) });

// The address and its password must never reach a log.
function expectNoAddress(env: Env, role: Role, output: string) {
  const url = new URL(env.url(role));
  expect(output).not.toContain(url.password);
  expect(output).not.toContain("://");
  expect(output).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
}

const tablesIn = async (env: Env) =>
  (
    await env.owner.query<{ name: string }>(
      `select schemaname || '.' || tablename as name from pg_tables
       where schemaname in ('app', 'auth', 'migration') order by 1`,
    )
  ).rows.map((row) => row.name);

let env: Env | undefined;
afterEach(async () => {
  await env?.drop();
  env = undefined;
});

describe("the migration job", () => {
  it("migrates an empty database as turfer_migrate and names each migration", async () => {
    env = await freshDatabase({ migrate: false });
    const { status, output } = await runAs(env, "turfer_migrate");

    expect(status, output).toBe(0);
    for (const name of await migrationNames()) {
      expect(output).toContain(name);
    }
    const owners = await env.owner.query<{ owner: string }>(
      `select distinct tableowner as owner from pg_tables where schemaname in ('app', 'auth')`,
    );
    expect(owners.rows).toEqual([{ owner: "turfer_migrate" }]);
    expectNoAddress(env, "turfer_migrate", output);
  });

  it("changes nothing when the database is up to date", async () => {
    env = await freshDatabase();
    const before = await tablesIn(env);
    const { status, output } = await runAs(env, "turfer_migrate");

    expect(status, output).toBe(0);
    expect(output).toContain("No migration to run");
    expect(await tablesIn(env)).toEqual(before);
  });

  // The app's own role cannot create a table, so the job fails as turfer_app
  // and the database stays empty.
  it("fails as turfer_app, and leaves the database as it was", async () => {
    env = await freshDatabase({ migrate: false });
    const { status, output } = await runAs(env, "turfer_app");

    expect(status).toBe(1);
    expect(output).toContain("42501");
    expect(await tablesIn(env)).toEqual([]);
    expectNoAddress(env, "turfer_app", output);
  });

  // The test Postgres trusts every login, so a role that does not exist
  // stands in for a login that fails.
  it("fails when it cannot log in, without the address or the password", async () => {
    env = await freshDatabase({ migrate: false });
    const url = new URL(env.url("turfer_migrate"));
    url.username = "turfer_invented";
    url.password = "invented-wrong-password";
    const { status, output } = await job({ MIGRATE_DATABASE_URL: url.toString() });

    expect(status).toBe(1);
    expect(output).toContain("28000");
    expect(output).not.toContain("invented-wrong-password");
    expectNoAddress(env, "turfer_migrate", output);
    expect(await tablesIn(env)).toEqual([]);
  });

  // An older image lacks a migration the database already ran. The job must
  // refuse and say so: going back is not possible, and the app must not start.
  it("refuses a database that ran a migration this version lacks, and says so", async () => {
    env = await freshDatabase();
    await env.owner.query(
      `insert into migration.kysely_migration (name, timestamp) values ('9999_invented', $1)`,
      [new Date().toISOString()],
    );
    const before = await tablesIn(env);
    const { status, output } = await runAs(env, "turfer_migrate");

    expect(status).toBe(1);
    expect(output).toContain("corrupted migrations");
    expect(output).toContain("9999_invented");
    expect(output).toContain("Nothing was changed");
    expect(await tablesIn(env)).toEqual(before);
    expectNoAddress(env, "turfer_migrate", output);
  });

  // The running app may hold a lock on a table that a migration changes. The
  // job waits for it 10 seconds at most and then stops, so the queries of the
  // app never queue up behind a migration that waits. Nothing is changed, and
  // the rollout can be tried again.
  it("gives up on a table that stays locked, and changes nothing", async () => {
    env = await freshDatabase();
    // Back to before 0011_rides_api, which changes the table of rides.
    const names = await migrationNames();
    const before = names.slice(0, names.indexOf("0011_rides_api"));
    for (let i = before.length; i < names.length; i++) await migrateDownOne(env.db("turfer_migrate"));
    const ran = async () =>
      (await env!.owner.query<{ name: string }>("select name from migration.kysely_migration order by name")).rows.map(
        (row) => row.name,
      );
    expect(await ran()).toEqual(before);

    const app = await env.owner.connect();
    let result: { status: number | null; output: string };
    const started = Date.now();
    try {
      await app.query("begin");
      await app.query("lock table app.ride in access share mode");
      result = await runAs(env, "turfer_migrate");
    } finally {
      await app.query("rollback");
      app.release();
    }

    expect(result.status, result.output).toBe(1);
    expect(result.output).toContain("55P03");
    expect(result.output).toContain("Nothing was changed");
    expect(Date.now() - started).toBeLessThan(30_000);
    expect(await ran()).toEqual(before);
    expectNoAddress(env, "turfer_migrate", result.output);
  });

  it("stops without MIGRATE_DATABASE_URL and names it", async () => {
    const { status, output } = await job({});

    expect(status).toBe(1);
    expect(output).toContain("MIGRATE_DATABASE_URL");
  });
});

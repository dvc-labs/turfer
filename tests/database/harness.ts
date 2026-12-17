// Each test file gets an empty database of its own, in the Postgres that
// TEST_DATABASE_URL names, with the real roles from bootstrap.sql. Every
// role logs in for itself, so the tests see exactly what the app will see.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Kysely, PostgresDialect, sql } from "kysely";
import pg from "pg";
import { migrateUp } from "../../apps/server/src/db/migrate.ts";
import { asProfile, createPool } from "../../apps/server/src/db/postgres.ts";

export const roles = ["turfer_migrate", "turfer_app", "turfer_auth", "turfer_backup"] as const;
export type Role = (typeof roles)[number];

// Rows come back as unknown values, and each test says what it expects. These
// are the column names the tests read.
type Column =
  | "TimeZone"
  | "distance_m"
  | "gone"
  | "id"
  | "last_version"
  | "locale"
  | "n"
  | "price_cents"
  | "profileId"
  | "r"
  | "service_date"
  | "turfs"
  | "version";
export type Row = Partial<Record<Column, unknown>>;
export type Query = (text: string, values?: unknown[]) => Promise<pg.QueryResult<Row>>;

const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);

// The tests create and drop databases and change the passwords of roles, so
// they refuse any Postgres that is not on this machine.
function testDatabaseUrl() {
  const value = process.env["TEST_DATABASE_URL"];
  if (!value) {
    throw new Error("Set TEST_DATABASE_URL: see postgres-test in compose.dev.yml.");
  }
  const url = new URL(value);
  if (!loopback.has(url.hostname)) {
    throw new Error("TEST_DATABASE_URL must point to a Postgres on this machine.");
  }
  return url;
}

const superUrl = testDatabaseUrl();
// A new password for every run, made of hex digits only, so it needs no quoting.
const rolePassword = randomBytes(24).toString("hex");

function urlFor(database: string, role?: Role) {
  const url = new URL(superUrl);
  url.pathname = `/${database}`;
  if (role) {
    url.username = role;
    url.password = rolePassword;
  }
  return url.toString();
}

async function asSuperuser(statement: string, values: unknown[] = []) {
  const client = new pg.Client({ connectionString: superUrl.toString() });
  await client.connect();
  try {
    return await client.query<{ n: number }>(statement, values);
  } finally {
    await client.end();
  }
}

// A pool that ends has asked its connections to close, but they may still be
// open for a moment. Dropping the database "with (force)" then cuts them off,
// and the cut surfaces as an error that nothing handles. Wait for them first.
async function untilDisconnected(database: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { rows } = await asSuperuser(
      "select count(*)::int as n from pg_stat_activity where datname = $1",
      [database],
    );
    if (rows[0]?.n === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export async function freshDatabase(options: { migrate?: boolean } = {}) {
  const name = `turfer_test_${randomBytes(4).toString("hex")}`;
  await asSuperuser(`create database ${name}`);

  // The superuser in the new database, to set things up and to look around.
  const owner = createPool(urlFor(name), 2);
  const bootstrap = new URL("../../apps/server/src/db/bootstrap.sql", import.meta.url);
  await owner.query(await readFile(bootstrap, "utf8"));
  for (const role of roles) await owner.query(`alter role ${role} password '${rolePassword}'`);

  const pools = new Map<string, pg.Pool>();
  function pool(role: Role, max = 4) {
    const key = `${role}/${max}`;
    let p = pools.get(key);
    if (!p) {
      p = createPool(urlFor(name, role), max);
      pools.set(key, p);
    }
    return p;
  }

  const kyselies = new Map<Role, Kysely<unknown>>();
  function db<DB = unknown>(role: Role): Kysely<DB> {
    let k = kyselies.get(role);
    if (!k) {
      k = new Kysely<unknown>({ dialect: new PostgresDialect({ pool: pool(role) }) });
      kyselies.set(role, k);
    }
    return k as Kysely<DB>;
  }

  if (options.migrate !== false) await migrateUp(db("turfer_migrate"));

  // A user as Better Auth creates it, and the profile the app makes for it.
  async function createProfile(email = `${randomBytes(4).toString("hex")}@example.test`) {
    const profileId = randomUUID();
    await pool("turfer_auth").query(
      `insert into auth."user" (id, name, email, "emailVerified", "profileId")
       values ($1, 'Test Turfer', $2, true, $3)`,
      [randomUUID(), email, profileId],
    );
    await asProfile(db("turfer_app"), profileId, (trx) =>
      sql`insert into app.profile (id) values (${profileId})`.execute(trx),
    );
    return profileId;
  }

  // As the app, in one transaction for one profile.
  function as<T>(profileId: string, work: (q: Query) => Promise<T>) {
    return inProfile(pool("turfer_app"), profileId, work);
  }

  // A line and three stops from the catalogue, as the sync of step 5.1 will
  // write them. Made-up data.
  async function catalogue() {
    const q = (text: string, values: unknown[]) => owner.query<Row>(text, values);
    const line = await q(
      `insert into app.line (source, source_id, public_number, color)
       values ('delijn', $1, '34', '#FFD800') returning id`,
      [randomUUID()],
    );
    const stops: string[] = [];
    for (const [number, stopName] of [
      ["101234", "Teststad Station"],
      ["101235", "Teststad Markt"],
      ["012345", "Teststad Kerk"],
    ]) {
      const stop = await q(
        `insert into app.stop (source, source_id, stop_number, name)
         values ('delijn', $1, $2, $3) returning id`,
        [randomUUID(), number, stopName],
      );
      stops.push(stop.rows[0]?.id as string);
    }
    return { line: line.rows[0]?.id as string, stops: stops as [string, string, string] };
  }

  async function drop() {
    for (const k of kyselies.values()) await k.destroy().catch(() => undefined);
    for (const p of pools.values()) await p.end().catch(() => undefined);
    await owner.end();
    await untilDisconnected(name);
    await asSuperuser(`drop database ${name} with (force)`);
  }

  // The address of this database, for a tool outside the test process: as
  // the superuser, or as one of the roles.
  const url = (role?: Role) => urlFor(name, role);

  return { owner, pool, db, url, createProfile, as, catalogue, drop };
}

export type Env = Awaited<ReturnType<typeof freshDatabase>>;

// One transaction that first names its profile, as asProfile does, but with
// plain SQL so that a test can write any query, also a wrong one.
export async function inProfile<T>(p: pg.Pool, profileId: string, work: (q: Query) => Promise<T>) {
  const client = await p.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.profile_id', $1, true)", [profileId]);
    const result = await work((text, values = []) => client.query<Row>(text, values));
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

// The Postgres error code and message of a failed query, or "ok".
export async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "ok";
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return `${e.code ?? "?"} ${e.message ?? ""}`;
  }
}

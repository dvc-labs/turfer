// A connection that Postgres ends (a restart, a failover, pg_terminate_backend
// or its own idle_in_transaction_session_timeout) fails one request, never
// the server. Without a listener for 'error' on the pool and on each of its
// connections, node-postgres throws the error where nothing can catch it, and
// the server stops (finding M2 of the D2 review of step 3.8b).
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestClock } from "../../apps/server/src/clock.ts";
import { appLimits, createAppPool, createAuthPool, createPool, type PoolLog } from "../../apps/server/src/db/postgres.ts";
import { type Env, freshDatabase } from "./harness.ts";
import { startTurfers } from "./turfers.ts";

let env: Env;
const opened: pg.Pool[] = [];

// What the pools logged: a code each, never a message, which may name the
// address of the database.
function recorder() {
  const lines: unknown[] = [];
  const log: PoolLog = { warn: (fields: unknown) => void lines.push(fields) };
  return { log, lines };
}

beforeAll(async () => {
  env = await freshDatabase();
});

afterAll(async () => {
  for (const made of opened) await made.end().catch(() => undefined);
  await env.drop();
});

async function backendOf(client: pg.PoolClient): Promise<number> {
  const { rows } = await client.query<{ pid: number }>("select pg_backend_pid() as pid");
  const pid = rows[0]?.pid;
  if (pid === undefined) throw new Error("no backend");
  return pid;
}

async function terminate(pid: number) {
  await env.owner.query("select pg_terminate_backend($1)", [pid]);
}

const until = async (done: () => boolean) => {
  for (let tries = 0; tries < 100 && !done(); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
};

const pools = {
  app: (log: PoolLog) => createAppPool(env.url("turfer_app"), log),
  auth: (log: PoolLog) => createAuthPool(env.url("turfer_auth"), log),
  plain: (log: PoolLog) => createPool(env.url("turfer_app"), log, 1),
};

describe.each(Object.entries(pools))("the %s pool, when Postgres ends a connection", (_name, make) => {
  it("logs the code of an idle connection that ends, and keeps working", async () => {
    const { log, lines } = recorder();
    const pool = make(log);
    opened.push(pool);
    const client = await pool.connect();
    const pid = await backendOf(client);
    client.release();

    await terminate(pid);
    await until(() => lines.length > 0);

    expect(lines).toContainEqual({ code: "57P01" });
    expect((await pool.query<{ one: number }>("select 1 as one")).rows[0]?.one).toBe(1);
  });

  it("logs the code of a connection in use that ends, and keeps working", async () => {
    const { log, lines } = recorder();
    const pool = make(log);
    opened.push(pool);
    const client = await pool.connect();
    const pid = await backendOf(client);

    await terminate(pid);
    await until(() => lines.length > 0);
    client.release(true);

    expect(lines).toContainEqual({ code: "57P01" });
    expect((await pool.query<{ one: number }>("select 1 as one")).rows[0]?.one).toBe(1);
  });
});

describe("the pool of sign-in", () => {
  it("has the limits of the app", async () => {
    const pool = createAuthPool(env.url("turfer_auth"), recorder().log);
    opened.push(pool);
    const shown = async (name: string) => (await pool.query<Record<string, string>>(`show ${name}`)).rows[0]?.[name];

    expect(pool.options).toMatchObject({ max: 5, ...appLimits });
    expect(await shown("statement_timeout")).toBe("10s");
    expect(await shown("lock_timeout")).toBe("5s");
    expect(await shown("idle_in_transaction_session_timeout")).toBe("15s");
  });

  it("survives a transaction that Postgres ends for sitting idle", async () => {
    const { log, lines } = recorder();
    const pool = createPool(env.url("turfer_auth"), log, 1, { idle_in_transaction_session_timeout: 200 });
    opened.push(pool);
    const client = await pool.connect();
    await client.query("begin");
    await until(() => lines.length > 0);

    await expect(client.query("select 1")).rejects.toThrow();
    client.release(true);
    expect(lines).toContainEqual({ code: "25P03" });
  });
});

// The real app, with both its pools: the app's as turfer_app and sign-in's as
// turfer_auth.
describe("the server, when Postgres ends its connections", () => {
  it("answers the next request, and the one after a lock on the tables of sign-in", { timeout: 20_000 }, async () => {
    const world = await startTurfers(new TestClock("2026-12-20T10:00:00Z"));
    try {
      const turfer = await world.turfer();
      expect((await turfer.call("GET", "/v1/me")).statusCode).toBe(200);

      await world.env.owner.query(
        `select pg_terminate_backend(pid) from pg_stat_activity
          where datname = current_database() and usename in ('turfer_app', 'turfer_auth')`,
      );
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect((await turfer.call("GET", "/v1/me")).statusCode).toBe(200);

      // A lock that sign-in waits for: with the limits of the app, its pool
      // gives up after lock_timeout, and the request ends instead of hanging.
      const holder = await world.env.owner.connect();
      try {
        await holder.query("begin");
        await holder.query("lock table auth.session in access exclusive mode");
        const started = Date.now();
        const answer = await turfer.call("GET", "/v1/me");
        expect(Date.now() - started).toBeLessThan(9_000);
        expect(answer.statusCode).toBeGreaterThanOrEqual(500);
      } finally {
        await holder.query("rollback");
        holder.release();
      }
      expect((await turfer.call("GET", "/v1/me")).statusCode).toBe(200);
      expect(world.logLines.join("")).toContain('"code":"57P01"');
    } finally {
      await world.close();
    }
  });
});

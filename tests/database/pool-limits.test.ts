// Limits on the connections of the app (finding D2-L6 of the review of step
// 2.7) and of the migration job. Without them one hanging query or one lock
// holds a connection for ever; with ten of those the app stops answering. With
// them only that one request fails, with an error the log names.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appLimits, createAppPool, createPool, migrationLimits } from "../../apps/server/src/db/postgres.ts";
import { type Env, freshDatabase, outcome, quietLog } from "./harness.ts";

let env: Env;
const opened: pg.Pool[] = [];

function pool(options: Parameters<typeof createPool>[3], max = 2) {
  const made = createPool(env.url("turfer_app"), quietLog, max, options);
  opened.push(made);
  return made;
}

beforeAll(async () => {
  env = await freshDatabase();
});

afterAll(async () => {
  for (const made of opened) await made.end().catch(() => undefined);
  await env.drop();
});

describe("the limits", () => {
  it("are the ones chosen for the app and for the migration job", () => {
    expect(appLimits).toEqual({
      connectionTimeoutMillis: 5_000,
      statement_timeout: 10_000,
      lock_timeout: 5_000,
      idle_in_transaction_session_timeout: 15_000,
      query_timeout: 15_000,
    });
    expect(migrationLimits).toEqual({ connectionTimeoutMillis: 15_000, lock_timeout: 10_000 });
  });

  it("reach Postgres on every connection of the app", async () => {
    const app = createAppPool(env.url("turfer_app"), quietLog);
    opened.push(app);
    const shown = async (name: string) => (await app.query<Record<string, string>>(`show ${name}`)).rows[0]?.[name];

    expect(await shown("statement_timeout")).toBe("10s");
    expect(await shown("lock_timeout")).toBe("5s");
    expect(await shown("idle_in_transaction_session_timeout")).toBe("15s");
  });
});

// Each limit at work, with a short value so that the test stays quick.
describe("each limit at work", () => {
  it("a query that runs too long is cut off by the database", async () => {
    expect(await outcome(() => pool({ statement_timeout: 200 }).query("select pg_sleep(2)"))).toMatch(/^57014 /);
  });

  it("waiting too long for a lock ends with an error, not a queue", async () => {
    const holder = await env.owner.connect();
    try {
      await holder.query("begin");
      await holder.query("lock table app.setting in access exclusive mode");

      expect(await outcome(() => pool({ lock_timeout: 200 }).query("select * from app.setting"))).toMatch(/^55P03 /);
    } finally {
      await holder.query("rollback");
      holder.release();
    }
  });

  it("a transaction left open without work is ended, and its connection with it", async () => {
    const idle = pool({ idle_in_transaction_session_timeout: 200 });
    const errors: Error[] = [];
    idle.on("error", (error) => errors.push(error));
    const client = await idle.connect();
    const ended = new Promise((resolve) => client.on("error", (error) => resolve(errors.push(error))));
    await client.query("begin");
    await new Promise((resolve) => setTimeout(resolve, 600));

    await expect(client.query("select 1")).rejects.toThrow();
    await ended;
    expect(errors.length).toBeGreaterThan(0);
    client.release(true);
  });

  it("a request does not wait for ever when every connection is busy", async () => {
    const busy = pool({ connectionTimeoutMillis: 200 }, 1);
    const held = await busy.connect();
    try {
      await expect(busy.connect()).rejects.toThrow(/timeout/i);
    } finally {
      held.release();
    }
  });

  it("the app stops listening to a database that says nothing", async () => {
    await expect(pool({ query_timeout: 200 }).query("select pg_sleep(2)")).rejects.toThrow(/timeout/i);
  });
});

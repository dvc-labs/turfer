// The real server, started as in the container, against a database of its
// own: it listens only once the database has exactly its migrations.
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { migrateUp } from "../../apps/server/src/db/migrate.ts";
import { type Env, freshDatabase } from "./harness.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

// Made-up settings, apart from the database. Nothing here reaches a real service.
const settings = {
  APP_URL: "http://127.0.0.1:8080",
  ADMIN_URL: "http://127.0.0.1:8081",
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: "1025",
  MAIL_FROM: "noreply@example.com",
  GOOGLE_CLIENT_ID: "invented-client-id",
  GOOGLE_CLIENT_SECRET: "invented-client-secret",
  GOOGLE_ALLOWED_SUB: "100000000000000000001",
  AUTH_SERVER_SECRET: "invented-server-secret-0123456789abcdefghijklmnop",
  AUTH_HMAC_KEY: "invented-hmac-key-0123456789abcdefghijklmnopqrstu",
  NOTE_KEYS: "1:invented-note-key-0123456789abcdefghijklmnopq",
  PASSWORD_PEPPERS: "1:invented-pepper-0123456789abcdefghijklmnopqrstu",
};

let env: Env | undefined;
let server: ChildProcess | undefined;
afterEach(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((resolve) => server?.once("exit", resolve));
    server.kill("SIGKILL");
    await exited;
  }
  server = undefined;
  await env?.drop();
  env = undefined;
});

function start(database: Env, extra: Record<string, string> = {}) {
  const child = spawn(process.execPath, ["apps/server/src/index.ts"], {
    cwd: root,
    env: {
      ...settings,
      DATABASE_URL: database.url("turfer_app"),
      AUTH_DATABASE_URL: database.url("turfer_auth"),
      ...extra,
    },
  });
  server = child;
  let output = "";
  const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
  // Resolves once the output holds the text, or with false once the server stopped.
  const seen = (text: string) =>
    new Promise<boolean>((resolve) => {
      const look = () => {
        if (output.includes(text)) resolve(true);
      };
      child.stdout.on("data", look);
      child.stderr.on("data", look);
      look();
      void exited.then(() => resolve(output.includes(text)));
    });
  return { child, exited, seen, output: () => output };
}

// The server names its own address when it listens; never the database's.
const expectNoAddress = (database: Env, output: string) => {
  const url = new URL(database.url("turfer_app"));
  expect(output).not.toContain(url.password);
  expect(output).not.toContain("postgres://");
  expect(output).not.toContain(url.pathname.slice(1));
};

describe("starting the server", () => {
  // Listens on port 8080, as in the container, and stops cleanly on the
  // signal Coolify sends.
  it("listens on a database that fits, and stops on SIGTERM", async () => {
    env = await freshDatabase();
    const s = start(env);

    expect(await s.seen("Server listening at"), s.output()).toBe(true);
    expect(s.output()).toContain("The database has the migrations of this version.");
    s.child.kill("SIGTERM");
    expect(await s.exited).toBe(0);
  });

  // Finding M1 of the D2 review of step 3.8b: a sub taken out of the
  // configuration ends every session of its account at the next start, also
  // one that is never used again, so that it cannot come back with the sub.
  it("ends every session of an account without an admitted Google sub before it listens", async () => {
    env = await freshDatabase();
    const sessionFor = async (sub: string | null) => {
      const user = randomUUID();
      await env?.owner.query(
        `insert into auth."user" (id, name, email, "emailVerified", "updatedAt", "profileId", locale)
          values ($1, 'Invented', $2, true, now(), $3, 'nl')`,
        [user, `${user}@example.test`, randomUUID()],
      );
      if (sub !== null) {
        await env?.owner.query(
          `insert into auth.account (id, "accountId", "providerId", "userId", "updatedAt") values ($1, $2, 'google', $3, now())`,
          [randomUUID(), sub, user],
        );
      }
      const id = randomUUID();
      await env?.owner.query(
        `insert into auth.session (id, "expiresAt", token, "updatedAt", "userId", "staySignedIn") values ($1, now() + interval '7 days', $2, now(), $3, true)`,
        [id, randomUUID(), user],
      );
      return id;
    };
    const admitted = await sessionFor(settings.GOOGLE_ALLOWED_SUB);
    const removed = await sessionFor("100000000000000000077");
    const withoutGoogle = await sessionFor(null);

    const s = start(env);

    expect(await s.seen("Server listening at"), s.output()).toBe(true);
    const { rows } = await env.owner.query<{ id: string }>("select id from auth.session");
    expect(rows.map((row) => row.id)).toEqual([admitted]);
    const ended = s.output().indexOf("Ended 2 sessions of accounts that may not get in");
    expect(ended).toBeGreaterThan(-1);
    expect(ended).toBeLessThan(s.output().indexOf("Server listening at"));
    for (const id of [removed, withoutGoogle]) expect(s.output()).not.toContain(id);
    s.child.kill("SIGTERM");
    expect(await s.exited).toBe(0);
  });

  // Without that the list would not hold, so the server does not listen. A
  // wrong AUTH_DATABASE_URL shows here first, as a role that may not touch
  // the tables of sign-in does: the log names the variable and the code,
  // never the address.
  it("stops with an exit code when it cannot end those sessions, naming the variable and the code only", async () => {
    env = await freshDatabase();
    const s = start(env, { AUTH_DATABASE_URL: env.url("turfer_app") });

    expect(await s.exited).toBe(1);
    expect(s.output()).toContain("AUTH_DATABASE_URL");
    expect(s.output()).toContain("42501");
    expect(s.output()).not.toContain("Server listening at");
    expectNoAddress(env, s.output());
  });

  // As when Coolify starts the app before the migration job is done.
  it("waits on a database without its migrations, and listens once they ran", async () => {
    env = await freshDatabase({ migrate: false });
    const s = start(env);

    expect(await s.seen("Waiting for the migration job"), s.output()).toBe(true);
    expect(s.output()).not.toContain("Server listening at");
    await migrateUp(env.db("turfer_migrate"));

    expect(await s.seen("Server listening at"), s.output()).toBe(true);
    expectNoAddress(env, s.output());
    s.child.kill("SIGTERM");
    expect(await s.exited).toBe(0);
  });

  // An older version on a newer database: no way back after a migration.
  it("stops at once on a database that is ahead of it, with an exit code", async () => {
    env = await freshDatabase();
    await env.owner.query(
      `insert into migration.kysely_migration (name, "timestamp") values ('9999_newer', now()::text)`,
    );
    const started = Date.now();
    const s = start(env);

    expect(await s.exited).toBe(1);
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(s.output()).toContain("database_ahead");
    expect(s.output()).toContain("9999_newer");
    expect(s.output()).not.toContain("Server listening at");
    expectNoAddress(env, s.output());
  });

  // Step 3.5c: Coolify hands GOOGLE_ALLOWED_SUB_TWO over empty when it has no
  // value, as on production. That is no second account, and no reason to stop.
  it("listens with an empty GOOGLE_ALLOWED_SUB_TWO", async () => {
    env = await freshDatabase();
    const s = start(env, { GOOGLE_ALLOWED_SUB_TWO: "" });

    expect(await s.seen("Server listening at"), s.output()).toBe(true);
    s.child.kill("SIGTERM");
    expect(await s.exited).toBe(0);
  });

  it("stops at once when GOOGLE_ALLOWED_SUB_TWO is the account of GOOGLE_ALLOWED_SUB, naming it without the value", async () => {
    env = await freshDatabase();
    const s = start(env, { GOOGLE_ALLOWED_SUB_TWO: settings.GOOGLE_ALLOWED_SUB });

    expect(await s.exited).toBe(1);
    expect(s.output()).toContain("GOOGLE_ALLOWED_SUB_TWO");
    expect(s.output()).not.toContain(settings.GOOGLE_ALLOWED_SUB);
    expect(s.output()).not.toContain("Server listening at");
  });
});

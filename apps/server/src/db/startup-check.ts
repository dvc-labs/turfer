// The app starts only on a database that has exactly the migrations of its
// own version. The migration job is a Coolify resource of its own, and
// Coolify starts both at once, so the app keeps the order itself: while the
// database lacks migrations or does not answer, it waits; on a database that
// is ahead of it, it stops at once. An older version never runs on a newer
// database, because after a migration there is no way back (migrations.md).
import { Kysely, PostgresDialect, sql } from "kysely";
import pg from "pg";
import type { Clock } from "../clock.ts";
import { sqlFileProvider } from "./migrate.ts";
import { type PoolLog, createPool } from "./postgres.ts";

// One connection, for this check only, with a limit on every step. A
// connection that is not made gives up after 5 seconds. A query that waits,
// for a lock for instance, is cut off by the database itself after 5
// seconds, which leaves the connection usable. And if the database says
// nothing at all, the client stops listening after 10.
export function startupDatabase(address: string, log: PoolLog): Kysely<unknown> {
  return new Kysely<unknown>({
    dialect: new PostgresDialect({
      pool: createPool(address, log, 1, { connectionTimeoutMillis: 5_000, statement_timeout: 5_000, query_timeout: 10_000 }),
    }),
  });
}

export type MigrationState =
  | { kind: "ready" }
  | { kind: "behind"; missing: string[] }
  | { kind: "ahead"; unknown: string[] }
  | { kind: "unlisted"; reason: string }
  | { kind: "unreachable"; reason: string };

// The migrations of this version: the files in its own image.
export async function ownMigrations(): Promise<string[]> {
  return Object.keys(await sqlFileProvider.getMigrations()).sort();
}

export function compareMigrations(own: readonly string[], applied: readonly string[]): MigrationState {
  const unknown = applied.filter((name) => !own.includes(name));
  if (unknown.length > 0) {
    return { kind: "ahead", unknown };
  }
  const missing = own.filter((name) => !applied.includes(name));
  return missing.length > 0 ? { kind: "behind", missing } : { kind: "ready" };
}

// No list of migrations yet (an empty database: 42P01, 3F000), or none the
// app may read yet (before 0010: 42501). Some migrations of this version are
// missing, but which ones, and whether any ran, is unknown: the log gives
// the code instead of naming them all.
const unlistedCodes = new Set(["42P01", "3F000", "42501"]);

// Only a code: the message of a failed connection may name the address.
function reasonOf(error: unknown) {
  if (error instanceof pg.DatabaseError) {
    return error.code ?? "unknown";
  }
  if (error instanceof Error && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  if (error instanceof Error && /timeout/i.test(error.message)) {
    return "timeout";
  }
  return "unknown";
}

// As turfer_app, which may read the names of the migrations that ran and
// nothing else of the bookkeeping (migration 0010).
export async function checkDatabase(db: Kysely<unknown>, own: readonly string[]): Promise<MigrationState> {
  try {
    const { rows } = await sql<{ name: string }>`select name from migration.kysely_migration`.execute(db);
    return compareMigrations(
      own,
      rows.map((row) => row.name),
    );
  } catch (error) {
    const reason = reasonOf(error);
    return unlistedCodes.has(reason) ? { kind: "unlisted", reason } : { kind: "unreachable", reason };
  }
}

export type StartupErrorCode = "database_ahead" | "database_behind" | "database_unreachable";

// Carries migration names and error codes only, so that it is safe to log.
export class StartupError extends Error {
  readonly code: StartupErrorCode;

  constructor(code: StartupErrorCode, message: string) {
    super(message);
    this.name = "StartupError";
    this.code = code;
  }
}

// Such as "2 migrations", and the names to go with it.
const count = (names: readonly string[]) => `${names.length} migration${names.length === 1 ? "" : "s"}`;
const list = (names: readonly string[]) => `(${names.join(", ")})`;

function describe(state: Exclude<MigrationState, { kind: "ready" }>) {
  switch (state.kind) {
    case "behind":
      return `The database lacks ${count(state.missing)} of this version ${list(state.missing)}. Waiting for the migration job.`;
    case "unlisted":
      return (
        `The list of migrations cannot be read (${state.reason}), so which migrations ran is unknown. ` +
        "Waiting for the migration job."
      );
    case "unreachable":
      return `The database cannot be read (${state.reason}). Trying again.`;
    case "ahead":
      return (
        `The database has ${count(state.unknown)} this version does not know ${list(state.unknown)}. ` +
        "This version is older than the database and does not start."
      );
  }
}

// Why the app stops after waiting. A list it may not read counts as behind:
// the migration job is what fixes both.
function givingUp(state: Exclude<MigrationState, { kind: "ready" | "ahead" }>, minutes: number) {
  switch (state.kind) {
    case "behind":
      return new StartupError(
        "database_behind",
        `The database still lacks ${count(state.missing)} of this version ${list(state.missing)} after ${minutes} minutes. Has the migration job run?`,
      );
    case "unlisted":
      return new StartupError(
        "database_behind",
        `The list of migrations still cannot be read (${state.reason}) after ${minutes} minutes. Has the migration job run?`,
      );
    case "unreachable":
      return new StartupError(
        "database_unreachable",
        `The database could not be read for ${minutes} minutes (${state.reason}).`,
      );
  }
}

export interface WaitOptions {
  check: () => Promise<MigrationState>;
  clock: Clock;
  sleep: (ms: number) => Promise<void>;
  log: { info(line: string): void; warn(line: string): void };
  // Long enough for Coolify to build and run the migration job; after that
  // the app stops, and Docker starts it again.
  timeoutMs?: number;
  intervalMs?: number;
  // The longest one check may take. A check that has not answered by then
  // counts as a database that cannot be reached, so that the limit above
  // holds whatever the check does.
  checkTimeoutMs?: number;
}

// The check, or "unreachable" if it takes too long. Its own promise is left
// alone: there is no way to stop it from here.
function inTime(check: () => Promise<MigrationState>, ms: number): Promise<MigrationState> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ kind: "unreachable", reason: "timeout" }), ms);
    check()
      .then(resolve, reject)
      .finally(() => clearTimeout(timer));
  });
}

export async function waitForDatabase({
  check,
  clock,
  sleep,
  log,
  timeoutMs = 5 * 60_000,
  intervalMs = 5_000,
  checkTimeoutMs = 15_000,
}: WaitOptions): Promise<void> {
  const start = clock.now();
  let last = "";
  for (;;) {
    const state = await inTime(check, checkTimeoutMs);
    if (state.kind === "ready") {
      log.info("The database has the migrations of this version.");
      return;
    }
    if (state.kind === "ahead") {
      throw new StartupError("database_ahead", describe(state));
    }
    const line = describe(state);
    if (line !== last) {
      log.warn(line);
      last = line;
    }
    const waited = clock.now().since(start).total("milliseconds");
    if (waited >= timeoutMs) {
      throw givingUp(state, Math.round(timeoutMs / 60_000));
    }
    await sleep(intervalMs);
  }
}

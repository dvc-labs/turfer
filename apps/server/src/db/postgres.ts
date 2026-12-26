// Connections to Postgres, and the one way the app works for a profile.
import { type Kysely, type Transaction, sql } from "kysely";
import pg from "pg";
import type { Logger } from "pino";

// node-postgres turns a date column into a JavaScript Date at local midnight.
// On a machine in Brussels that is the evening before in UTC, so a day could
// shift. Turfer keeps a date as the text Postgres sends, such as 2026-03-29.
type Parser = (value: string) => unknown;
const keepText: Parser = (value) => value;
const types: pg.CustomTypesConfig = {
  getTypeParser: (id, format): Parser =>
    id === pg.types.builtins.DATE ? keepText : (pg.types.getTypeParser(id, format) as Parser),
};

type Limits = Pick<
  pg.PoolConfig,
  "connectionTimeoutMillis" | "statement_timeout" | "lock_timeout" | "idle_in_transaction_session_timeout" | "query_timeout"
>;

// Where a pool says that Postgres ended one of its connections.
export type PoolLog = Pick<Logger, "warn">;

// Only the code: the message of a network error may name the address.
const codeOf = (error: Error) => ("code" in error && typeof error.code === "string" ? error.code : "unknown");

// Postgres can end a connection at any time: a restart, a failover, or its
// own idle_in_transaction_session_timeout. node-postgres then emits 'error',
// on the connection and, for an idle one, on the pool. An emitter without a
// listener throws where nothing can catch it, and the server stops. With a
// listener on both only the request that used the connection fails, and the
// pool makes a new one. The pool takes away its own listener while a
// connection is in use, so each connection gets one of its own that stays.
export function createPool(connectionString: string, log: PoolLog, max = 10, options: Limits = {}) {
  const pool = new pg.Pool({ connectionString, max, types, ...options });
  pool.on("connect", (client) => {
    client.on("error", (error) => {
      log.warn({ code: codeOf(error) }, "Postgres ended a connection");
    });
  });
  // The connection's own listener has logged it already.
  pool.on("error", () => undefined);
  return pool;
}

// Without limits one hanging query or one lock holds a connection for ever,
// and with all ten held the app stops answering. With them only that request
// fails. A connection from the pool within 5 seconds; Postgres cuts off a
// query after 10, a wait for a lock after 5, and ends a transaction that sits
// open without work after 15; and the app stops listening after 15 to a
// database that says nothing at all.
export const appLimits = {
  connectionTimeoutMillis: 5_000,
  statement_timeout: 10_000,
  lock_timeout: 5_000,
  idle_in_transaction_session_timeout: 15_000,
  query_timeout: 15_000,
} as const satisfies Limits;

// The pool of the app, as turfer_app.
export const createAppPool = (connectionString: string, log: PoolLog) => createPool(connectionString, log, 10, appLimits);

// The pool of Better Auth, as turfer_auth, with the same limits: a hanging
// query of sign-in would otherwise hold one of its five connections for ever.
export const createAuthPool = (connectionString: string, log: PoolLog) => createPool(connectionString, log, 5, appLimits);

// The migration job waits at most 10 seconds for a lock that the running app
// holds, and then stops without changing anything: the queries of the app
// must not queue up behind a migration that waits. A migration itself may
// take as long as it needs.
export const migrationLimits = { connectionTimeoutMillis: 15_000, lock_timeout: 10_000 } as const satisfies Limits;

// Every request of a signed-in user runs in one transaction that first names
// its profile. Row security then shows only that profile's rows. The setting
// ends with the transaction, so a pooled connection never carries a profile
// into the next request, and without it the app sees nothing at all.
export function asProfile<DB, T>(db: Kysely<DB>, profileId: string, work: (trx: Transaction<DB>) => Promise<T>) {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.profile_id', ${profileId}, true)`.execute(trx);
    return work(trx);
  });
}

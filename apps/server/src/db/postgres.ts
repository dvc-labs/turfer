// Connections to Postgres, and the one way the app works for a profile.
import { type Kysely, type Transaction, sql } from "kysely";
import pg from "pg";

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

export function createPool(connectionString: string, max = 10, options: Limits = {}) {
  return new pg.Pool({ connectionString, max, types, ...options });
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
export const createAppPool = (connectionString: string) => createPool(connectionString, 10, appLimits);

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

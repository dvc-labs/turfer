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

export function createPool(
  connectionString: string,
  max = 10,
  options: Pick<pg.PoolConfig, "connectionTimeoutMillis" | "statement_timeout" | "query_timeout"> = {},
) {
  return new pg.Pool({ connectionString, max, types, ...options });
}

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

// The migration job. compose.migrate.yaml runs it in a Coolify resource of
// its own, before the app at every rollout, as turfer_migrate. The new app
// waits at its start until the database has its migrations. This runs every
// migration the database lacks, all in one transaction, so a failure changes
// nothing. The app never runs this, and never has the password of
// turfer_migrate.
import { Kysely, PostgresDialect } from "kysely";
import pg from "pg";
import { ConfigError, loadMigrationConfig } from "../config.ts";
import { logCrashes } from "../crash.ts";
import { createLogger } from "../logger.ts";
import { MigrationError, migrateUp } from "./migrate.ts";
import { createPool, migrationLimits } from "./postgres.ts";

const logger = createLogger();
logCrashes(logger, process, (code) => process.exit(code));

// Kysely's own complaint about the list of migrations, such as "corrupted
// migrations: previously executed migration 0008_name is missing" when this
// version is older than the database. It names migrations, never the address.
const aboutTheList = /^corrupted migrations: [\w .,]+$/;

// What may be logged about a failure. Postgres's own message names the
// problem and never the address; a network error names the address, so only
// its code is kept.
function describe(error: unknown) {
  const cause = error instanceof MigrationError ? error.cause : error;
  const reason =
    cause instanceof pg.DatabaseError
      ? `${cause.code ?? "?????"} ${cause.message}`
      : cause instanceof Error && "code" in cause
        ? String(cause.code)
        : cause instanceof Error && aboutTheList.test(cause.message)
          ? cause.message
          : "unknown error";
  const heading = error instanceof Error ? error.message : "The migrations could not run.";
  return `${heading} Nothing was changed. Cause: ${reason}`;
}

let address: string;
try {
  address = loadMigrationConfig().MIGRATE_DATABASE_URL;
} catch (error) {
  if (!(error instanceof ConfigError)) {
    throw error;
  }
  logger.fatal(error.message);
  process.exit(1);
}

// One connection: Kysely runs the whole set in one transaction. A database
// that does not answer, or a table that stays locked, stops the rollout
// instead of holding it up.
const db = new Kysely<unknown>({
  dialect: new PostgresDialect({ pool: createPool(address, logger, 1, migrationLimits) }),
});
try {
  const applied = await migrateUp(db);
  logger.info(applied.length > 0 ? `Migrated: ${applied.join(", ")}.` : "No migration to run.");
} catch (error) {
  logger.fatal(describe(error));
  process.exitCode = 1;
} finally {
  await db.destroy();
}

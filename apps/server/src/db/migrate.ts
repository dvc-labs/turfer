// The migrations are plain SQL files, run by Kysely's Migrator. Kysely brings
// the lock, the bookkeeping table and one transaction for a whole run, so a
// failing step changes nothing. Every step has its way back (down).
import { readFile, readdir } from "node:fs/promises";
import { type Kysely, sql } from "kysely";
import {
  type Migration,
  type MigrationProvider,
  type MigrationResultSet,
  Migrator,
  NO_MIGRATIONS,
} from "kysely/migration";

const folder = new URL("./migrations/", import.meta.url);
const up = ".up.sql";

// 0001_name.up.sql and 0001_name.down.sql make one migration called 0001_name.
export const sqlFileProvider: MigrationProvider = {
  async getMigrations() {
    const names = (await readdir(folder))
      .filter((file) => file.endsWith(up))
      .map((file) => file.slice(0, -up.length))
      .sort();
    const migrations: Record<string, Migration> = {};
    for (const name of names) {
      const forward = await readFile(new URL(`${name}.up.sql`, folder), "utf8");
      const back = await readFile(new URL(`${name}.down.sql`, folder), "utf8");
      migrations[name] = {
        up: async (db) => {
          await sql.raw(forward).execute(db);
        },
        down: async (db) => {
          await sql.raw(back).execute(db);
        },
      };
    }
    return migrations;
  },
};

// Runs as turfer_migrate, the owner of the schema. The app never has that role.
function migratorFor(db: Kysely<unknown>) {
  return new Migrator({ db, provider: sqlFileProvider, migrationTableSchema: "migration" });
}

// Kysely reports a failure instead of throwing it. This throws it, named after
// the migration that failed, and otherwise returns the names of the
// migrations that ran.
export class MigrationError extends Error {
  readonly migration: string | undefined;

  constructor(migration: string | undefined, cause: unknown) {
    super(migration ? `The migration ${migration} failed.` : "The migrations could not run.", { cause });
    this.name = "MigrationError";
    this.migration = migration;
  }
}

async function run(step: Promise<MigrationResultSet>) {
  const { error, results = [] } = await step;
  if (error) {
    throw new MigrationError(results.find((result) => result.status === "Error")?.migrationName, error);
  }
  return results.map((result) => result.migrationName);
}

export const migrateUp = (db: Kysely<unknown>) => run(migratorFor(db).migrateToLatest());
export const migrateDownOne = (db: Kysely<unknown>) => run(migratorFor(db).migrateDown());
export const migrateDownAll = (db: Kysely<unknown>) => run(migratorFor(db).migrateTo(NO_MIGRATIONS));

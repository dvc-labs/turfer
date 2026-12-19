// Entry point of the server: API, sign-in, public pages and admin.
import { setTimeout as sleep } from "node:timers/promises";
import { Kysely, PostgresDialect } from "kysely";
import { buildApp } from "./app.ts";
import { systemClock } from "./clock.ts";
import { type Config, ConfigError, loadConfig } from "./config.ts";
import { logCrashes } from "./crash.ts";
import { createPool } from "./db/postgres.ts";
import { StartupError, checkDatabase, ownMigrations, waitForDatabase } from "./db/startup-check.ts";
import { createLogger } from "./logger.ts";

const logger = createLogger();
logCrashes(logger, process, (code) => process.exit(code));

let config: Config;
try {
  // Read now, so that a missing setting stops the server before it listens.
  config = loadConfig();
} catch (error) {
  if (!(error instanceof ConfigError)) {
    throw error;
  }
  logger.fatal(error.message);
  process.exit(1);
}

// Listen only on a database with exactly the migrations of this version. One
// connection, for this check only; a try that hangs gives up after 5 seconds.
const own = await ownMigrations();
const db = new Kysely<unknown>({
  dialect: new PostgresDialect({ pool: createPool(config.DATABASE_URL, 1, { connectionTimeoutMillis: 5_000 }) }),
});
let refused: StartupError | undefined;
try {
  await waitForDatabase({
    check: () => checkDatabase(db, own),
    clock: systemClock,
    sleep: (ms) => sleep(ms),
    log: { info: (line) => logger.info(line), warn: (line) => logger.warn(line) },
  });
} catch (error) {
  if (!(error instanceof StartupError)) {
    throw error;
  }
  refused = error;
} finally {
  await db.destroy();
}
if (refused) {
  logger.fatal(`${refused.code}: ${refused.message}`);
  process.exit(1);
}

const app = buildApp({ logger });

// Coolify stops a container with SIGTERM: finish open requests first. Set up
// before listening, because Fastify logs that it listens before listen()
// returns, and a signal without a handler kills the process outright.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}

// Every interface inside the container. compose.yaml publishes the port on the
// loopback interface of the host only.
await app.listen({ host: "0.0.0.0", port: 8080 });

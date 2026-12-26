// Entry point of the server: API, sign-in, public pages and admin.
import { setTimeout as sleep } from "node:timers/promises";
import { buildApp } from "./app.ts";
import { admittedSubs } from "./auth/auth.ts";
import { endSessionsNotAdmitted } from "./auth/sessions.ts";
import { systemClock } from "./clock.ts";
import { type Config, ConfigError, loadConfig } from "./config.ts";
import { logCrashes } from "./crash.ts";
import { createAuthPool } from "./db/postgres.ts";
import { StartupError, checkDatabase, ownMigrations, startupDatabase, waitForDatabase } from "./db/startup-check.ts";
import { installOutgoingFetch } from "./http/outgoing.ts";
import { createLogger } from "./logger.ts";

const logger = createLogger();
logCrashes(logger, process, (code) => process.exit(code));
// Before anything calls out: every call carries the User-Agent turferdvc,
// also those that Better Auth makes to Google.
installOutgoingFetch();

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

// Listen only on a database with exactly the migrations of this version.
const own = await ownMigrations();
const db = startupDatabase(config.DATABASE_URL, logger);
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
  // Closing must not hold the start up either, if the database went silent.
  await Promise.race([db.destroy(), sleep(5_000)]);
}
if (refused) {
  logger.fatal(`${refused.code}: ${refused.message}`);
  process.exit(1);
}

// The sessions of every account that may not get in end now, also those
// that are never used again (finding M1 of the D2 review of step 3.8b).
// Without that the server does not start: its list would not hold.
const authPool = createAuthPool(config.AUTH_DATABASE_URL, logger);
try {
  await endSessionsNotAdmitted(authPool, admittedSubs(config), logger);
} catch (error) {
  const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "unknown";
  // The variable by name, for a role or password that is wrong; never its value.
  logger.fatal({ code }, "Could not end the sessions of accounts that may not get in, as the role of AUTH_DATABASE_URL");
  process.exit(1);
} finally {
  await Promise.race([authPool.end(), sleep(5_000)]);
}

const app = buildApp({ logger, config });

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

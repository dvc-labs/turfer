// Entry point of the server: API, sign-in, public pages and admin.
import { buildApp } from "./app.ts";
import { ConfigError, loadConfig } from "./config.ts";
import { logCrashes } from "./crash.ts";
import { createLogger } from "./logger.ts";

const logger = createLogger();
logCrashes(logger, process, (code) => process.exit(code));

try {
  // Read now, so that a missing setting stops the server before it listens.
  loadConfig();
} catch (error) {
  if (!(error instanceof ConfigError)) {
    throw error;
  }
  logger.fatal(error.message);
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

// Entry point of the server: API, sign-in, public pages and admin.
import { ConfigError, loadConfig } from "./config.ts";
import { createLogger } from "./logger.ts";

const logger = createLogger();

try {
  loadConfig();
} catch (error) {
  if (!(error instanceof ConfigError)) {
    throw error;
  }
  logger.fatal(error.message);
  process.exitCode = 1;
}

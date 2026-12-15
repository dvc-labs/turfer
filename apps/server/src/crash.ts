// An error that nothing caught goes through the logger, so that it is masked
// like every other line, and then stops the server: its state is unknown.
import type { EventEmitter } from "node:events";
import type { Logger } from "pino";

export function logCrashes(
  logger: Logger,
  target: Pick<EventEmitter, "on">,
  exit: (code: number) => void,
): void {
  const crash = (error: unknown) => {
    logger.fatal(error, "The server crashed");
    exit(1);
  };
  target.on("uncaughtException", crash);
  target.on("unhandledRejection", crash);
}

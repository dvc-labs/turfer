// The server for the end-to-end tests. The server starts only on a database
// with exactly its migrations, so this makes one on the test Postgres, as the
// database tests do, and drops it again when Playwright stops the server.
import { spawn } from "node:child_process";
import { freshDatabase } from "../tests/database/harness.ts";

const database = await freshDatabase();
const server = spawn(process.execPath, ["apps/server/src/index.ts"], {
  stdio: "inherit",
  env: {
    ...process.env,
    DATABASE_URL: database.url("turfer_app"),
    AUTH_DATABASE_URL: database.url("turfer_auth"),
  },
});

let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  if (server.exitCode === null) {
    const exited = new Promise((resolve) => server.once("exit", resolve));
    server.kill("SIGTERM");
    await exited;
  }
  await database.drop();
  process.exit(code);
}

process.once("SIGTERM", () => void stop(0));
process.once("SIGINT", () => void stop(0));
server.once("exit", (code) => void stop(code ?? 1));

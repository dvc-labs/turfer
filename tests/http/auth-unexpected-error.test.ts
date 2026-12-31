// An error the library did not expect, such as one of Postgres, the router of
// Better Auth wrote whole to the console itself (better-call, "#
// SERVER_ERROR"), past the logger that masks, with any values of a row in its
// detail (turfer-ops#130). The library now throws such an error, and Turfer
// answers it as the router did, a bare 500, with only its code in the log.
// Every refusal and redirect of the library stays its own answer. Without a
// database: the memory adapter of the library, and a hash that fails as a
// write of Postgres would.
import { BlockList } from "node:net";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { fastify } from "fastify";
import { DatabaseError } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerUnexpected, authOptions } from "../../apps/server/src/auth/auth.ts";
import { addAuthRoutes } from "../../apps/server/src/auth/routes.ts";
import { signUp, signUpFloorMs } from "../../apps/server/src/auth/sign-up.ts";
import { useErrorFormat } from "../../apps/server/src/http/errors.ts";
import { createLogger } from "../../apps/server/src/logger.ts";
import { testConfig } from "../config-fixture.ts";

const invented = "row.value.130@example.invalid";
const refusal = () =>
  Object.assign(new DatabaseError('new row for relation "account" violates check constraint "invented"', 99, "error"), {
    code: "23514",
    detail: `Failing row contains (${invented}, an invented value).`,
  });

const consoleNames = ["log", "info", "warn", "error", "debug"] as const;
let spoken: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => {
  spoken = consoleNames.map((name) => vi.spyOn(globalThis.console, name).mockImplementation(() => undefined));
  // The check of breaches finds nothing; no call leaves the machine.
  vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(new Response("0000000000000000000000000000000000A:1\r\n")));
});
afterEach(() => vi.restoreAllMocks());

function setUp() {
  const lines: string[] = [];
  const logger = createLogger({ write: (line: string) => void lines.push(line) });
  const config = testConfig();
  const options = authOptions({
    config,
    pool: {} as never,
    logger,
    registration: () => Promise.resolve("open"),
    hashing: { hash: () => Promise.reject(refusal()), verify: () => Promise.resolve(false), load: () => ({ running: 0, waiting: 0 }), work: () => Promise.resolve(Buffer.alloc(32)) },
  });
  const library = betterAuth({ ...options, database: memoryAdapter({ user: [], account: [], session: [], verification: [] }) });
  return { lines, logger, config, library };
}

const registration = { email: "someone.new@example.invalid", password: "a long enough invented password", locale: "nl", accepted_terms: true, at_least_13: true };

describe("an error the library did not expect", () => {
  it("is handed back by the library, which writes nothing of it to the console", async () => {
    const { config, library } = setUp();
    const origin = new URL(config.APP_URL).origin;

    const call = library.handler(
      // The body as Turfer builds it for the library (sign-up.ts).
      new Request(`${origin}/v1/auth/sign-up/email`, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ name: "Turfer", ...registration }),
      }),
    );

    await expect(call).rejects.toMatchObject({ code: "23514" });
    for (const spy of spoken) expect(spy).not.toHaveBeenCalled();
  });

  it("gets the answer it had, a 500 after the floor, and only its code in the log", async () => {
    const { lines, logger, config, library } = setUp();
    const origin = new URL(config.APP_URL).origin;
    const handler = answerUnexpected(library.handler, logger);
    const app = fastify({ loggerInstance: logger });
    useErrorFormat(app);
    addAuthRoutes(app, { handler }, config.APP_URL, {
      "/sign-up/email": {
        handler: signUp({ handler, pool: { query: () => Promise.resolve({ rows: [] }) } as never, registration: () => Promise.resolve("open"), proxies: new BlockList(), origin, log: logger }),
      },
    });
    const started = performance.now();

    const response = await app.inject({ method: "POST", url: "/v1/auth/sign-up/email", headers: { origin }, payload: registration });

    expect([response.statusCode, response.json()]).toEqual([500, { code: "internal_error" }]);
    expect(performance.now() - started).toBeGreaterThanOrEqual(signUpFloorMs - 5);
    const written = lines.join("\n");
    expect(written).toContain('"code":"23514"');
    expect(written).toContain('"outcome":"internal_error"');
    expect(written).not.toContain(invented);
    expect(written).not.toContain("Failing row");
    for (const spy of spoken) expect(spy).not.toHaveBeenCalled();
    await app.close();
  });
});

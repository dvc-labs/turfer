// Every registration holds its request until its answer leaves, and that
// answer waits for the floor of 600 ms also when its work is done or its
// body was refused. So all registrations on their way, from the moment they
// come in until their answer, have a bound of their own: past it, 503
// server_busy at once, before the body is checked, the same for every
// address (security architecture of CodeRabbit on turfer#114, Beslissingen
// 2026-12-31). Without a database: registration is closed here, so nothing
// is read but the setting.
import { BlockList } from "node:net";
import { type FastifyInstance, fastify } from "fastify";
import { pino } from "pino";
import { afterAll, describe, expect, it } from "vitest";
import { answeringBounds, registrationRetryAfter, signUp, signUpFloorMs } from "../apps/server/src/auth/sign-up.ts";

const apps: FastifyInstance[] = [];
afterAll(async () => {
  for (const app of apps) await app.close();
});

function closedRegistration() {
  const app = fastify();
  apps.push(app);
  app.post(
    "/v1/auth/sign-up/email",
    signUp({
      handler: () => Promise.reject(new Error("the library is not asked while closed")),
      pool: { query: () => Promise.reject(new Error("the database of sign-in is not asked while closed")) },
      registration: () => Promise.resolve("closed"),
      proxies: new BlockList(),
      origin: "http://127.0.0.1:8080",
      log: pino({ level: "silent" }),
    }),
  );
  return app;
}

const body = (email: string, password = "an invented password") => ({ email, password, locale: "nl", accepted_terms: true, at_least_13: true });

describe("registrations on their way", () => {
  it("answers one past the bound at once with 503 server_busy, before it checks the body, also while closed", async () => {
    expect(answeringBounds).toEqual({ atOnce: 256, waiting: 0, waitMs: 1 });
    const app = closedRegistration();
    const placed = Array.from({ length: answeringBounds.atOnce }, (_, n) =>
      app.inject({ method: "POST", url: "/v1/auth/sign-up/email", payload: body(`placed.${String(n)}@example.test`) }),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));

    const started = performance.now();
    const [valid, invalid] = await Promise.all([
      app.inject({ method: "POST", url: "/v1/auth/sign-up/email", payload: body("one.more@example.test") }),
      app.inject({ method: "POST", url: "/v1/auth/sign-up/email", payload: body("too.short@example.test", "1234567") }),
    ]);
    const answeredIn = performance.now() - started;

    for (const response of [valid, invalid]) {
      expect([response.statusCode, response.json()]).toEqual([503, { code: "server_busy" }]);
      expect(response.headers["retry-after"]).toBe(String(registrationRetryAfter));
    }
    expect(answeredIn).toBeLessThan(signUpFloorMs / 2);
    const answers = await Promise.all(placed);
    expect(new Set(answers.map((response) => `${String(response.statusCode)} ${response.body}`))).toEqual(new Set(['200 {"next":"confirm_address"}']));
  });

  // A full wave of refusals, then a full wave of registrations: a refusal
  // that kept its place would leave the second wave a 503 (review of the
  // repair).
  it("frees its place once the answer has left, also after a refusal", async () => {
    const app = closedRegistration();
    const wave = (name: string, password?: string) =>
      Promise.all(
        Array.from({ length: answeringBounds.atOnce }, (_, n) =>
          app.inject({ method: "POST", url: "/v1/auth/sign-up/email", payload: body(`${name}.${String(n)}@example.test`, password) }),
        ),
      );

    const refused = await wave("refused", "1234567");
    const again = await wave("again");

    expect(new Set(refused.map((response) => `${String(response.statusCode)} ${response.json<{ code: string }>().code}`))).toEqual(new Set(["400 password_too_short"]));
    expect(new Set(again.map((response) => `${String(response.statusCode)} ${response.body}`))).toEqual(new Set(['200 {"next":"confirm_address"}']));
  });
});

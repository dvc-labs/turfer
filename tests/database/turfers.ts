// Turfers for the tests of the API: signed in through Google as played by
// google.ts, on a database of their own and the real app. All data is made up.
import type { LightMyRequestResponse } from "fastify";
import { expect, vi } from "vitest";
import { type App, buildApp } from "../../apps/server/src/app.ts";
import type { Clock } from "../../apps/server/src/clock.ts";
import { installOutgoingFetch } from "../../apps/server/src/http/outgoing.ts";
import { createLogger } from "../../apps/server/src/logger.ts";
import { testConfig } from "../config-fixture.ts";
import { type Browser, fakeGoogle, origin, signIn } from "./google.ts";
import { freshDatabase } from "./harness.ts";

export type Method = "GET" | "POST" | "PUT" | "DELETE";

export interface Turfer {
  app: App;
  browser: Browser;
  profileId: string;
  headers: () => Record<string, string>;
  call: (method: Method, url: string, payload?: object) => Promise<LightMyRequestResponse>;
}

export const codeOf = (response: LightMyRequestResponse) => [response.statusCode, response.json<{ code?: string }>().code];

export async function startTurfers(clock: Clock) {
  const env = await freshDatabase();
  const google = fakeGoogle();
  vi.stubGlobal("fetch", google.base);
  installOutgoingFetch();
  const { line, stops } = await env.catalogue();
  const apps: App[] = [];
  const logLines: string[] = [];
  // The configuration names two Google accounts at most, and a session ends
  // once its account is not among them (sessions.ts). These apps let in
  // every Turfer made here, and nobody else.
  const admitted = new Set<string>();

  function build(overrides: Record<string, string> = {}) {
    const config = testConfig({ DATABASE_URL: env.url("turfer_app"), AUTH_DATABASE_URL: env.url("turfer_auth"), ...overrides });
    return buildApp({ logger: createLogger({ write: (text) => void logLines.push(text) }), config, clock, admitted });
  }

  // An app on the same database and sessions, closed at the end.
  function appWith(overrides: Record<string, string> = {}) {
    const app = build(overrides);
    apps.push(app);
    return app;
  }

  // The app every Turfer talks to after signing in.
  let shared: App | undefined;

  // Registration is closed: only the accounts in admitted get in. Each
  // Turfer is added there and signs in through the shared app.
  let turfers = 0;
  async function turfer(): Promise<Turfer> {
    turfers++;
    const sub = `2000000000000000${String(turfers).padStart(5, "0")}`;
    const email = `turfer${String(turfers)}@example.test`;
    admitted.add(sub);
    shared ??= appWith();
    const app = shared;
    const { browser } = await signIn(app, google, { sub, email, name: "Invented Turfer" });
    const headers = () => browser.headers({ origin });
    const call = (method: Method, url: string, payload?: object) =>
      app.inject({ method, url, headers: headers(), ...(payload === undefined ? {} : { payload }) });
    // The profile is made on first use.
    expect((await call("GET", "/v1/me")).statusCode).toBe(200);
    const user = await env.owner.query<{ profileId: string }>(`select "profileId" from auth."user" where email = $1`, [email]);
    return { app, browser, headers, call, profileId: user.rows[0]?.profileId ?? "" };
  }

  async function close() {
    for (const app of apps) await app.close();
    vi.unstubAllGlobals();
    await env.drop();
  }

  return { env, line, stops, logLines, appWith, turfer, close };
}

export type Turfers = Awaited<ReturnType<typeof startTurfers>>;

// Sign-in with Google (step 3.1), against a real Postgres and the real app.
// Registration is closed: only the account in GOOGLE_ALLOWED_SUB gets in, and
// any other leaves nothing behind. Google itself is played by tests/database/
// google.ts, so no request leaves the machine. Made-up accounts only.
import { randomUUID } from "node:crypto";
import { termsVersion } from "@turfer/core";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { type LightMyRequestResponse, fastify } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp, type App } from "../../apps/server/src/app.ts";
import { type Auth, authBasePath, authOptions, createAuth, keyedHash } from "../../apps/server/src/auth/auth.ts";
import { addAuthRoutes } from "../../apps/server/src/auth/routes.ts";
import { endSessionsNotAdmitted, sessionOf } from "../../apps/server/src/auth/sessions.ts";
import { installOutgoingFetch } from "../../apps/server/src/http/outgoing.ts";
import { createLogger } from "../../apps/server/src/logger.ts";
import { inventedEnv, testConfig } from "../config-fixture.ts";
import { closedEndpoints, libraryEndpoints, libraryOfTheApp, tryAt } from "../http/auth-endpoints.ts";
import { authRecorder, expectPostsBuiltByTurfer } from "../http/auth-recorder.ts";
import { expectHostCookies } from "../http/cookies.ts";
import { expectCleanLog } from "../http/log-catcher.ts";
import { Browser, type FakeGoogle, type Identity, fakeGoogle, isTokenRequest, origin, signIn, signOut, signedIn } from "./google.ts";
import { type Env, type Row, freshDatabase } from "./harness.ts";

const owner: Identity = { sub: inventedEnv.GOOGLE_ALLOWED_SUB, email: "owner@example.test", name: "Invented Owner" };
const stranger: Identity = { sub: "100000000000000000099", email: "stranger@example.test", name: "Invented Stranger" };

const sessionCookie = "__Host-turfer.session_token";

let env: Env;
let google: FakeGoogle;
let app: App;
const lines: string[] = [];
const apps: App[] = [];

// An app for one allowed Google account. A test that watches what Turfer
// hands the library passes the watch of a recorder (auth-recorder.ts).
function appFor(allowedSub: string = owner.sub, watchAuth?: (handler: Auth["handler"]) => Auth["handler"]) {
  const config = testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth"), GOOGLE_ALLOWED_SUB: allowedSub });
  const made = buildApp({ logger: createLogger({ write: (line) => void lines.push(line) }), config, ...(watchAuth ? { watchAuth } : {}) });
  apps.push(made);
  return made;
}

beforeAll(async () => {
  env = await freshDatabase();
  google = fakeGoogle();
  vi.stubGlobal("fetch", google.base);
  installOutgoingFetch();
  app = appFor();
});

afterAll(async () => {
  for (const made of apps) await made.close();
  vi.unstubAllGlobals();
  await env.drop();
});

const tables = ['auth."user"', "auth.session", "auth.account", "auth.verification", 'auth."twoFactor"', "app.profile"];

// How many rows each table of sign-in holds, and the profiles of the app.
async function counts() {
  const result: Record<string, unknown> = {};
  for (const table of tables) {
    result[table] = (await env.owner.query<Row>(`select count(*)::int as n from ${table}`)).rows[0]?.n;
  }
  return result;
}

async function everything(): Promise<string> {
  const rows = [];
  for (const table of tables) rows.push(...(await env.owner.query<Record<string, unknown>>(`select * from ${table}`)).rows);
  return JSON.stringify(rows);
}

// An answer that ended a session expires both its cookies, each with the
// attributes of a __Host- cookie: a browser ignores the expiry of a __Host-
// cookie without Secure and Path=/.
function expectEndedCookies(response: { headers: Record<string, unknown> }) {
  const lines = [response.headers["set-cookie"] ?? []].flat() as string[];
  for (const name of [sessionCookie, "__Host-turfer.dont_remember"]) {
    const line = lines.find((one) => one.startsWith(`${name}=`)) ?? "";
    const attributes = line.split(";").map((part) => part.trim().toLowerCase());
    expect(attributes, name).toEqual(expect.arrayContaining(["max-age=0", "secure", "httponly", "samesite=lax", "path=/"]));
    expect(attributes.some((part) => part.startsWith("domain")), name).toBe(false);
  }
}

// A second browser with the same cookies: a copy kept from before.
function copyOf(browser: Browser): Browser {
  const copy = new Browser();
  for (const [name, value] of browser.jar) copy.jar.set(name, value);
  return copy;
}

const sessionToken = (browser: Browser) => decodeURIComponent(browser.jar.get(sessionCookie) ?? "").split(".")[0] ?? "";

describe("signing in with Google", () => {
  it("lets the configured account in, with a session in a __Host- cookie", async () => {
    // A proxy names the visitor's address; Turfer keeps it out of sign-in.
    const { back, browser } = await signIn(app, google, owner, new Browser(), { "x-forwarded-for": "203.0.113.7" });

    expect(back.statusCode).toBe(302);
    expect(back.headers.location).toBe("/app");
    expect(browser.jar.has(sessionCookie)).toBe(true);
    expect(await signedIn(app, browser)).toBe(true);
  });

  // From step 2.5: the bridge to the app schema is a random id, not the user id.
  it("gives a new account a random profile id and Dutch, and keeps no picture, token or address", async () => {
    const user = await env.owner.query<Record<string, unknown>>(
      `select id, "profileId", locale, image, email from auth."user" where email = $1`,
      [owner.email],
    );
    const account = await env.owner.query<Record<string, unknown>>(
      `select "providerId", "accountId", "accessToken", "refreshToken", "idToken" from auth.account`,
    );
    const sessions = await env.owner.query<Record<string, unknown>>(`select "ipAddress" from auth.session`);
    // The library writes an empty text where it knows no address.

    expect(user.rows).toHaveLength(1);
    expect(user.rows[0]?.["profileId"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(user.rows[0]?.["profileId"]).not.toBe(user.rows[0]?.["id"]);
    expect(user.rows[0]).toMatchObject({ locale: "nl", image: null });
    expect(account.rows).toEqual([
      { providerId: "google", accountId: owner.sub, accessToken: null, refreshToken: null, idToken: null },
    ]);
    expect(new Set(sessions.rows.map((row) => row["ipAddress"]))).toEqual(new Set([""]));
    expect(await everything()).not.toContain("203.0.113.7");
    expect(await everything()).not.toContain("invented-access-token");
  });

  it("signs the same account in again without a second user", async () => {
    const before = await counts();

    const { back } = await signIn(app, google, owner);

    expect(back.headers.location).toBe("/app");
    expect(await counts()).toEqual({ ...before, "auth.session": Number(before["auth.session"]) + 1 });
  });

  // Finding L19 of the D2 review of step 3.8b: the test above proved it only
  // after the first sign-in. At a later one the library would write Google's
  // new tokens over the old ones, were it not for updateAccountOnSignIn and
  // the hook that empties them (auth.ts).
  it("keeps no token of Google after the same account signs in again", async () => {
    await signIn(app, google, owner);
    await signIn(app, google, owner);
    const accounts = await env.owner.query<Record<string, unknown>>(
      `select "accessToken", "refreshToken", "idToken", "accessTokenExpiresAt", "refreshTokenExpiresAt"
       from auth.account where "providerId" = 'google' and "accountId" = $1`,
      [owner.sub],
    );

    expect(accounts.rows).toEqual([
      { accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null },
    ]);
    expect(await everything()).not.toContain("invented-refresh-token");
  });

  it("refuses any other Google account neatly, and leaves no trace", async () => {
    const before = await counts();

    const { back, browser } = await signIn(app, google, stranger);

    expect(back.statusCode).toBe(302);
    expect(new URL(back.headers.location ?? "", origin).pathname).toBe("/app");
    expect(new URL(back.headers.location ?? "", origin).searchParams.get("error")).toBe("account_not_allowed");
    expect(browser.jar.has(sessionCookie)).toBe(false);
    expect(await signedIn(app, browser)).toBe(false);
    expect(await counts()).toEqual(before);
    expect(await everything()).not.toContain(stranger.email);
    expect(await everything()).not.toContain(stranger.sub);
  });

  it("asks Google for the account with PKCE, for openid, e-mail and profile, and comes back to /v1/auth", async () => {
    const { authorize } = await signIn(app, google, owner);
    const asked = authorize.searchParams;

    expect(authorize.protocol).toBe("https:");
    expect(authorize.hostname).toBe("accounts.google.com");
    expect(asked.get("client_id")).toBe(inventedEnv.GOOGLE_CLIENT_ID);
    expect(asked.get("redirect_uri")).toBe(`${origin}/v1/auth/callback/google`);
    expect(asked.get("scope")?.split(" ").sort()).toEqual(["email", "openid", "profile"]);
    expect(asked.get("code_challenge_method")).toBe("S256");
    expect(asked.get("prompt")).toBe("select_account");
  });

  it("calls Google as turferdvc, over https", async () => {
    const calls = [];
    for (const request of google.requests) {
      if (isTokenRequest(await request.clone().text())) calls.push(request);
    }

    expect(calls.length).toBeGreaterThan(0);
    expect(calls.map((request) => request.headers.get("user-agent"))).toEqual(calls.map(() => "turferdvc"));
    expect(calls.map((request) => new URL(request.url).hostname)).toEqual(calls.map(() => "oauth2.googleapis.com"));
    expect(calls.map((request) => new URL(request.url).protocol)).toEqual(calls.map(() => "https:"));
  });

  it("decides itself which provider and where the browser comes back, whatever the browser asks", async () => {
    const browser = new Browser();
    const start = await app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/social",
      headers: { origin, "content-type": "application/json" },
      payload: { provider: "github", callbackURL: "https://elsewhere.example/", idToken: { token: "invented" } },
    });
    browser.take(start);
    const state = new URL(start.json<{ url: string }>().url).searchParams.get("state") ?? "";
    const back = await app.inject({
      method: "GET",
      url: `/v1/auth/callback/google?code=${google.codeFor(owner)}&state=${encodeURIComponent(state)}`,
      headers: browser.headers(),
    });

    expect(new URL(start.json<{ url: string }>().url).hostname).toBe("accounts.google.com");
    expect(back.headers.location).toBe("/app");
  });

  it("gets nowhere on the way back without the cookie of its start, and leaves nothing", async () => {
    const start = await app.inject({ method: "POST", url: "/v1/auth/sign-in/social", headers: { origin } });
    const state = new URL(start.json<{ url: string }>().url).searchParams.get("state") ?? "";
    const before = await counts();

    const back = await app.inject({
      method: "GET",
      url: `/v1/auth/callback/google?code=${google.codeFor(owner)}&state=${encodeURIComponent(state)}`,
    });

    expect(back.statusCode).toBe(302);
    expect(new URL(back.headers.location ?? "", origin).pathname).toBe("/app");
    expect(new URL(back.headers.location ?? "", origin).searchParams.get("error")).toBeTruthy();
    expect(back.cookies.filter((cookie) => cookie.name === sessionCookie && cookie.value !== "")).toEqual([]);
    expect(await counts()).toEqual(before);
  });
});

// Step 3.5a: after signing in, the browser comes back to the screen it
// opened. The page names that address, so anyone can name any address: the
// server takes only the path of a screen, and makes /app of everything else.
// Without that check a link could send someone who signs in to another site.
describe("the address to come back to", () => {
  const locationOf = async (body: object, identity = owner) => (await signIn(app, google, identity, new Browser(), {}, body)).back.headers.location;

  it.each(["/app", "/app/rides", "/app/rides/new", "/app/rides/edit"])("is the screen that was opened: %s", async (address) => {
    const { back, browser } = await signIn(app, google, owner, new Browser(), {}, { return_to: address });

    expect(back.statusCode).toBe(302);
    expect(back.headers.location).toBe(address);
    expect(await signedIn(app, browser)).toBe(true);
  });

  // The first sign-in of an account, which the library can send elsewhere
  // than a later one: Turfer names one address for both. Another app on the
  // same database, as only one Google account may sign in at a time.
  it("is the screen that was opened for an account that signs in for the first time, too", async () => {
    const newcomer: Identity = { sub: "100000000000000000055", email: "newcomer@example.test", name: "Invented Newcomer" };
    const users = async () => (await counts())['auth."user"'];
    const before = Number(await users());

    const { back, browser } = await signIn(appFor(newcomer.sub), google, newcomer, new Browser(), {}, { return_to: "/app/rides/new" });

    expect(back.headers.location).toBe("/app/rides/new");
    expect(browser.jar.has(sessionCookie)).toBe(true);
    expect(await users()).toBe(before + 1);
  });

  it.each([
    ["another site without a scheme", "//elsewhere.example"],
    ["another site without a scheme, under a path like the app's", "//elsewhere.example/app"],
    ["another site", "https://elsewhere.example/app/rides"],
    ["this site, named in full", `${origin}/app/rides`],
    ["a script", "javascript:alert(1)"],
    ["the home page", "/"],
    ["the API", "/v1/auth/sign-out"],
    ["a path next to /app", "/apple"],
    ["a way up out of /app", "/app/../v1/session"],
    ["a way up, encoded", "/app/%2e%2e/v1/session"],
    ["a backslash, which a browser reads as a slash", "/\\elsewhere.example"],
    ["an empty word", "/app//elsewhere.example"],
    ["a query", "/app/rides?next=//elsewhere.example"],
    ["a place on the page", "/app/rides#top"],
    ["a capital", "/App/rides"],
    ["a slash at the end", "/app/rides/"],
    ["a line break at the end", "/app/rides\n"],
    ["an address that is too long", `/app/${"a".repeat(4000)}`],
  ])("is /app instead of %s", async (_name, address) => {
    expect(await locationOf({ return_to: address })).toBe("/app");
  });

  it.each([
    ["a number", { return_to: 5 }],
    ["a list", { return_to: ["/app/rides"] }],
    ["nothing", {}],
    ["the library's own names", { callbackURL: "/app/rides", errorCallbackURL: "/app/rides", newUserCallbackURL: "/app/rides" }],
  ])("is /app for %s as the address", async (_name, body) => {
    expect(await locationOf(body)).toBe("/app");
  });

  it("never follows the library's own names next to it, whatever they say", async () => {
    const { start, back } = await signIn(app, google, owner, new Browser(), {}, {
      return_to: "/app/rides",
      provider: "github",
      callbackURL: "https://elsewhere.example/",
      errorCallbackURL: "https://elsewhere.example/",
      newUserCallbackURL: "https://elsewhere.example/",
    });

    expect(new URL(start.json<{ url: string }>().url).hostname).toBe("accounts.google.com");
    expect(back.headers.location).toBe("/app/rides");
  });

  // The sign-in screen stands at the address that was opened, so a refusal
  // is told there, and a second try still comes back to it.
  it("is where a refused account comes back as well, with the code, and without a session", async () => {
    const before = await counts();

    const { back, browser } = await signIn(app, google, stranger, new Browser(), {}, { return_to: "/app/rides/new" });
    const location = new URL(back.headers.location ?? "", origin);

    expect(back.statusCode).toBe(302);
    expect(location.origin).toBe(origin);
    expect(location.pathname).toBe("/app/rides/new");
    expect(location.searchParams.get("error")).toBe("account_not_allowed");
    expect(await signedIn(app, browser)).toBe(false);
    expect(await counts()).toEqual(before);
  });

  // Review of phase 3: each of these gave 200, which is meant. Whatever is
  // not the address of a screen becomes /app as the request comes in
  // (returnAddress), before the library sees it, so neither the state of the
  // sign-in nor the way back ever holds it.
  it.each([
    ["two slashes", "//elsewhere.example/x"],
    ["another site", "https://elsewhere.example/x"],
    ["a backslash", "/\\elsewhere.example"],
    ["a script", "javascript:alert(1)"],
    ["3000 characters", `/app/${"a".repeat(2995)}`],
  ])("is /app for an address with %s", async (_what, address) => {
    const { back, browser } = await signIn(app, google, owner, new Browser(), {}, { return_to: address });

    expect(back.statusCode).toBe(302);
    expect(back.headers.location).toBe("/app");
    expect(await signedIn(app, browser)).toBe(true);
  });

  it("is /app for a refused account that named another site", async () => {
    const { back } = await signIn(app, google, stranger, new Browser(), {}, { return_to: "//elsewhere.example" });
    const location = new URL(back.headers.location ?? "", origin);

    expect(location.origin).toBe(origin);
    expect(location.pathname).toBe("/app");
    expect(location.searchParams.get("error")).toBe("account_not_allowed");
  });

  // The address rides in the state of the sign-in, which only the server can
  // write: a browser cannot change it on the way back.
  it("cannot be changed on the way back from Google", async () => {
    const browser = new Browser();
    const start = await app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/social",
      headers: { origin, "content-type": "application/json" },
      payload: { return_to: "/app/rides" },
    });
    browser.take(start);
    const state = new URL(start.json<{ url: string }>().url).searchParams.get("state") ?? "";
    const back = await app.inject({
      method: "GET",
      url: `/v1/auth/callback/google?code=${google.codeFor(owner)}&state=${encodeURIComponent(state)}&callbackURL=${encodeURIComponent("https://elsewhere.example/")}&return_to=${encodeURIComponent("//elsewhere.example")}`,
      headers: browser.headers(),
    });

    expect(back.headers.location).toBe("/app/rides");
  });

  it("is not asked from another site", async () => {
    const start = await app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/social",
      headers: { origin: "https://elsewhere.example", "content-type": "application/json" },
      payload: { return_to: "/app/rides" },
    });

    expect(start.statusCode).toBe(403);
    expect(start.json()).toEqual({ code: "origin_not_allowed" });
  });

  // After signing out the browser has no session, wherever it came back to.
  it("leaves no session after signing out", async () => {
    const { browser } = await signIn(app, google, owner, new Browser(), {}, { return_to: "/app/rides" });
    expect(await signedIn(app, browser)).toBe(true);

    const out = await signOut(app, browser);

    expect(out.statusCode).toBe(200);
    expect(browser.jar.has(sessionCookie)).toBe(false);
    expect(await signedIn(app, browser)).toBe(false);
  });
});

describe("sessions", () => {
  // Regression test 7 of step 2.4, through the one check that every flow
  // test of sign-in uses (tests/http/cookies.ts): signIn and signOut in
  // google.ts pass their answers through it too.
  it("set every cookie with __Host-, Secure, HttpOnly, SameSite=Lax and Path=/, without Domain", async () => {
    const { start, back, browser } = await signIn(app, google, owner);
    const out = await signOut(app, browser);

    expect(expectHostCookies(start, back, out).length).toBeGreaterThanOrEqual(3);
  });

  it("fail the check of the cookies with a cookie that misses one of them", () => {
    const answer = (line: string) => ({ headers: { "set-cookie": [line] } });

    for (const line of [
      "turfer.session_token=x; Max-Age=60; Path=/; HttpOnly; Secure; SameSite=Lax",
      "__Host-turfer.session_token=x; Max-Age=60; Path=/; HttpOnly; SameSite=Lax",
      "__Host-turfer.session_token=x; Max-Age=60; Path=/; Secure; SameSite=Lax",
      "__Host-turfer.session_token=x; Max-Age=60; Path=/; HttpOnly; Secure; SameSite=None",
      "__Host-turfer.session_token=x; Max-Age=60; Path=/app; HttpOnly; Secure; SameSite=Lax",
      "__Host-turfer.session_token=x; Max-Age=60; Path=/; HttpOnly; Secure; SameSite=Lax; Domain=turfer.example",
    ]) {
      expect(() => expectHostCookies(answer(line)), line).toThrow();
    }
  });

  // Regression test 5 of step 2.4: a known limit of the library, accepted.
  it("keep the token readable in the database, where it works only with the signature of the server secret", async () => {
    const { browser } = await signIn(app, google, owner);
    const token = sessionToken(browser);
    const unsigned = new Browser();
    unsigned.jar.set(sessionCookie, token);

    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(await everything()).toContain(token);
    expect(await signedIn(app, unsigned)).toBe(false);
    expect(await signedIn(app, browser)).toBe(true);
  });

  // Two users, each in a browser of their own. Only one Google account may
  // sign in at a time, so the second user signs in through an app that allows
  // the other account, on the same database, and goes on there: a session
  // ends where its account may not get in (finding M1 of the D2 review).
  it("end with signing out, for that browser only, and another user's stays", async () => {
    const other = appFor(stranger.sub);
    const mine = (await signIn(app, google, owner)).browser;
    const theirs = (await signIn(other, google, stranger)).browser;
    const theirToken = sessionToken(theirs);

    const out = await signOut(app, mine);

    expect(out.statusCode).toBe(200);
    expect(await signedIn(app, mine)).toBe(false);
    expect(await signedIn(other, theirs)).toBe(true);
    expect(await everything()).toContain(theirToken);
  });

  // Review of phase 3: a copy of the cookie, kept from before signing out,
  // opens nothing afterwards: the session is gone on the server too.
  it("cannot be used again after signing out, by a copy of its cookie", async () => {
    const mine = (await signIn(app, google, owner)).browser;
    const kept = mine.jar.get(sessionCookie)!;
    const copy = () => {
      const browser = new Browser();
      browser.jar.set(sessionCookie, kept);
      return browser;
    };
    expect(await signedIn(app, copy())).toBe(true);

    const out = await signOut(app, mine);
    expect(out.statusCode).toBe(200);

    expect(await signedIn(app, copy())).toBe(false);
    const me = await app.inject({ method: "GET", url: "/v1/me", headers: copy().headers() });
    expect([me.statusCode, me.json()]).toEqual([401, { code: "unauthenticated" }]);
    expect(sessionToken(copy())).not.toBe("");
    expect(await everything()).not.toContain(sessionToken(copy()));
  });

  it("cannot be ended from another browser by sending a token without its signature", async () => {
    const mine = (await signIn(app, google, owner)).browser;
    const attacker = new Browser();
    attacker.jar.set(sessionCookie, sessionToken(mine));

    await app.inject({ method: "POST", url: "/v1/auth/sign-out", headers: attacker.headers({ origin }) });

    expect(await signedIn(app, mine)).toBe(true);
  });
});

describe("the route list", () => {
  // Every endpoint of the library that Turfer keeps closed, each with its
  // reason in tests/http/auth-endpoints.ts, among them the list of sessions,
  // which shows every session token. And the way back of another provider
  // than Google, under the one path of the callback that is open.
  const closed = [
    ...libraryEndpoints(libraryOfTheApp())
      .filter(({ method, key }) => `${method} ${key}` in closedEndpoints)
      .map(({ method, path }) => [method as "GET" | "POST", tryAt(path).slice(1)] as const),
    ["GET", "callback/apple"] as const,
  ];
  let browser: Browser;

  beforeAll(async () => {
    browser = (await signIn(app, google, owner)).browser;
  });

  // Regression test of step 2.4: six spellings, and one more that climbs out
  // of an allowed route.
  const spellings = (path: string) => [
    `${authBasePath}/${path}`,
    `${authBasePath}/${path}/`,
    `${authBasePath}//${path}`,
    `${authBasePath}/${path.toUpperCase()}`,
    `${authBasePath}/%${path.charCodeAt(0).toString(16)}${path.slice(1)}`,
    `${authBasePath}/${path}?x=1`,
    `${authBasePath}/sign-out/../${path}`,
  ];

  it("tries every closed endpoint of the library", () => {
    expect(closed.length).toBe(Object.keys(closedEndpoints).length + 1);
  });

  it.each(closed)("answers %s %s with 404 however it is spelled, also when signed in", async (method, path) => {
    expect(await signedIn(app, browser)).toBe(true);

    for (const url of spellings(path)) {
      const response = await app.inject({ method, url, headers: browser.headers({ origin }) });
      expect({ url, status: response.statusCode, body: response.json<unknown>() }).toEqual({
        url,
        status: 404,
        body: { code: "not_found" },
      });
    }
  });

  // Regression test 7 of step 2.4: what the route list keeps closed.
  it("closes a route that, without the list, would give every session token", async () => {
    const { browser } = await signIn(app, google, owner);
    const library = createAuth({
      config: testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth") }),
      pool: env.pool("turfer_auth"),
      logger: createLogger({ write: () => undefined }),
    });

    const straight = await library.handler(
      new Request(`${origin}${authBasePath}/list-sessions`, { headers: browser.headers({ origin }) }),
    );
    const sessions = (await straight.json()) as { token?: unknown }[];

    expect(straight.status).toBe(200);
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.every((session) => typeof session.token === "string")).toBe(true);
    expect((await app.inject({ method: "GET", url: `${authBasePath}/list-sessions`, headers: browser.headers() })).statusCode).toBe(404);
  });
});

// Turfer builds what the library gets, whatever the browser sends: a body
// from its own schema, with only the fields a route needs, and a POST
// without a query (finding L18 of the D2 review of step 3.8b). The library
// reads callbackURL from the query as well, and with its own check of the
// Origin on it refuses a sign-out whose query names another site. A recorder
// around its handler sees what really went through.
describe("what the library gets", () => {
  it("is built by Turfer: every POST without a query, with only the fields of its route", async () => {
    const recorder = authRecorder();
    const watched = appFor(owner.sub, recorder.watch);
    const browser = new Browser();
    const elsewhere = encodeURIComponent("//elders.example");

    const start = await watched.inject({
      method: "POST",
      url: `/v1/auth/sign-in/social?callbackURL=${elsewhere}&disableRedirect=true&provider=github`,
      headers: { origin, "content-type": "application/json" },
      payload: {
        return_to: "/app/rides",
        stay_signed_in: true,
        accepted_terms: true,
        at_least_13: true,
        locale: "fr",
        provider: "github",
        callbackURL: "//elders.example",
        newUserCallbackURL: "//elders.example",
        disableRedirect: true,
        idToken: { token: "invented" },
        extra: "invented",
      },
    });
    browser.take(start);
    const state = new URL(start.json<{ url: string }>().url).searchParams.get("state") ?? "";
    const back = await watched.inject({
      method: "GET",
      url: `/v1/auth/callback/google?code=${google.codeFor(owner)}&state=${encodeURIComponent(state)}&callbackURL=${elsewhere}`,
      headers: browser.headers(),
    });
    browser.take(back);
    const out = await watched.inject({
      method: "POST",
      url: `/v1/auth/sign-out?callbackURL=${elsewhere}`,
      headers: browser.headers({ origin, "content-type": "application/json" }),
      payload: { callbackURL: "//elders.example", disableRedirect: true, extra: "invented" },
    });

    expect([start.statusCode, back.statusCode, back.headers.location, out.statusCode]).toEqual([200, 302, "/app/rides", 200]);
    expect(await signedIn(watched, browser)).toBe(false);
    expectPostsBuiltByTurfer(recorder.requests, {
      "/sign-in/social": ["provider", "callbackURL", "errorCallbackURL", "additionalData"],
      "/sign-out": [],
    });
    expect(recorder.requests.find((request) => request.url.pathname.endsWith("/sign-in/social"))?.body).toEqual({
      provider: "google",
      callbackURL: "/app/rides",
      errorCallbackURL: "/app/rides",
      additionalData: { staySignedIn: true, agreedToTerms: true, locale: "fr", termsVersion },
    });
    // Only Google's way back keeps its query: the library needs its code and
    // its state, and takes nothing else from it.
    const callback = recorder.requests.filter((request) => request.method === "GET");
    expect(callback.map((request) => request.url.pathname)).toEqual(["/v1/auth/callback/google"]);
    expect(callback[0]?.url.searchParams.get("state")).toBe(state);
  });

  // A language Turfer does not write never reaches the library: the state
  // holds none, and the account gets Dutch (the first external review of
  // turfer#117). The hook in auth.ts checks it once more.
  it("gives the library no language that Turfer does not write", async () => {
    const recorder = authRecorder();
    const watched = appFor(owner.sub, recorder.watch);

    await watched.inject({
      method: "POST",
      url: "/v1/auth/sign-in/social",
      headers: { origin, "content-type": "application/json" },
      payload: { return_to: "/app/register", accepted_terms: true, at_least_13: true, locale: "xx" },
    });

    expect(recorder.requests.find((request) => request.url.pathname.endsWith("/sign-in/social"))?.body).toEqual({
      provider: "google",
      callbackURL: "/app/register",
      errorCallbackURL: "/app/register",
      additionalData: { staySignedIn: false, agreedToTerms: true, termsVersion },
    });
  });

  it("fails a POST with a query, or with a field its route does not take", () => {
    const sent = (url: string, body: unknown) => [{ method: "POST", url: new URL(url, origin), body }];

    expect(() => expectPostsBuiltByTurfer(sent("/v1/auth/sign-out?callbackURL=x", {}), { "/sign-out": [] })).toThrow(/query/);
    expect(() => expectPostsBuiltByTurfer(sent("/v1/auth/sign-out", { callbackURL: "x" }), { "/sign-out": [] })).toThrow(/fields/);
    expect(() => expectPostsBuiltByTurfer(sent("/v1/auth/sign-up/email", {}), { "/sign-out": [] })).toThrow(/route named/);
  });
});

// Finding M1 of the D2 review of step 3.8b: a session lasts a fixed time
// from signing in, whatever the use, and ends once its Google account may
// not get in any more. The switch Stay signed in on the sign-in screen picks
// the limit: 30 days on, one day off. The server holds the limit, so a
// browser that keeps or restores its cookie changes nothing.
describe("how long a session lasts", () => {
  const dontRemember = "__Host-turfer.dont_remember";
  const day = 24 * 60 * 60 * 1000;
  const staying = { return_to: "/app", stay_signed_in: true };
  const notStaying = { return_to: "/app", stay_signed_in: false };

  const rowOf = async (browser: Browser) =>
    (
      await env.owner.query<{ staySignedIn: boolean; createdAt: Date; expiresAt: Date }>(
        `select "staySignedIn", "createdAt", "expiresAt" from auth.session where token = $1`,
        [sessionToken(browser)],
      )
    ).rows[0];
  // As if the browser signed in that long ago.
  const signedInAgo = (browser: Browser, ms: number) =>
    env.owner.query(`update auth.session set "createdAt" = now() - make_interval(secs => $2) where token = $1`, [
      sessionToken(browser),
      ms / 1000,
    ]);
  const cookie = (response: { cookies: { name: string }[] }, name: string) =>
    response.cookies.find((one) => one.name === name) as
      | { value: string; maxAge?: number; expires?: Date; secure?: boolean; httpOnly?: boolean; sameSite?: string; path?: string; domain?: string }
      | undefined;
  const setCookies = (response: { headers: Record<string, unknown> }) => [response.headers["set-cookie"] ?? []].flat() as string[];

  it("lasts a day from signing in when the switch is off, in a cookie that the browser forgets", async () => {
    const { back, browser } = await signIn(app, google, owner, new Browser(), {}, notStaying);
    const row = await rowOf(browser);
    const session = cookie(back, sessionCookie);

    expect(row?.staySignedIn).toBe(false);
    expect(Math.abs((row?.expiresAt.getTime() ?? 0) - (row?.createdAt.getTime() ?? 0) - day)).toBeLessThan(60_000);
    expect(session?.maxAge).toBeUndefined();
    expect(session?.expires).toBeUndefined();
    expect(cookie(back, dontRemember)).toMatchObject({ secure: true, httpOnly: true, sameSite: "Lax", path: "/" });
    expect(cookie(back, dontRemember)?.domain).toBeUndefined();
    expect(setCookies(back).filter((line) => line.startsWith(`${sessionCookie}=`))).toHaveLength(1);
    expect(await signedIn(app, browser)).toBe(true);
  });

  it("is short when the page says nothing, or anything but a plain true", async () => {
    for (const body of [undefined, { return_to: "/app" }, { return_to: "/app", stay_signed_in: "true" }, { return_to: "/app", stay_signed_in: 1 }]) {
      const { browser } = await signIn(app, google, owner, new Browser(), {}, body);
      expect((await rowOf(browser))?.staySignedIn, JSON.stringify(body)).toBe(false);
    }
  });

  it("lasts at most 30 days when the switch is on, in a cookie for the week", async () => {
    const { back, browser } = await signIn(app, google, owner, new Browser(), {}, staying);

    expect((await rowOf(browser))?.staySignedIn).toBe(true);
    expect(cookie(back, sessionCookie)).toMatchObject({ maxAge: 7 * 24 * 60 * 60, secure: true, httpOnly: true, sameSite: "Lax", path: "/" });
    expect(cookie(back, dontRemember)).toBeUndefined();
    expect(setCookies(back).filter((line) => line.startsWith(`${sessionCookie}=`))).toHaveLength(1);
  });

  it("stays signed in after a short session in the same browser, and the mark of that one goes", async () => {
    const browser = (await signIn(app, google, owner, new Browser(), {}, notStaying)).browser;
    expect(browser.jar.has(dontRemember)).toBe(true);

    const { back } = await signIn(app, google, owner, browser, {}, staying);

    expect((await rowOf(browser))?.staySignedIn).toBe(true);
    expect(cookie(back, sessionCookie)?.maxAge).toBe(7 * 24 * 60 * 60);
    expect(cookie(back, dontRemember)?.maxAge).toBe(0);
    expect(browser.jar.has(dontRemember)).toBe(false);
  });

  it("ends a day after signing in when it does not stay, also when the browser drops the mark and keeps the cookie", async () => {
    const { browser } = await signIn(app, google, owner, new Browser(), {}, notStaying);
    // A browser that restores its tabs brings the cookie back; this one also
    // lost the mark, so the library moves the session on as if it stayed.
    browser.jar.delete(dontRemember);
    await env.owner.query(`update auth.session set "expiresAt" = now() + interval '1 hour' where token = $1`, [sessionToken(browser)]);
    await signedInAgo(browser, day - 60_000);
    expect(await signedIn(app, browser)).toBe(true);

    await signedInAgo(browser, day + 60_000);
    const answer = await app.inject({ method: "GET", url: "/v1/session", headers: browser.headers() });

    expect(answer.json<unknown>()).toEqual({ signed_in: false });
    expectEndedCookies(answer);
    expect(await rowOf(browser)).toBeUndefined();
  });

  it("ends 30 days after signing in when it stays, however often it is used", async () => {
    const { browser } = await signIn(app, google, owner, new Browser(), {}, staying);
    const kept = new Browser();
    kept.jar.set(sessionCookie, browser.jar.get(sessionCookie) ?? "");
    await signedInAgo(browser, 30 * day - 60_000);
    expect(await signedIn(app, browser)).toBe(true);

    await signedInAgo(browser, 30 * day + 60_000);
    const me = await app.inject({ method: "GET", url: "/v1/me", headers: browser.headers() });

    expect(me.statusCode).toBe(401);
    expectEndedCookies(me);
    expect(await rowOf(browser)).toBeUndefined();
    expect(await signedIn(app, kept)).toBe(false);
  });

  it("moves on with use at most once a day, unused for a week it ends, and a short one never moves on", async () => {
    const context = await createAuth({
      config: testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth") }),
      pool: env.pool("turfer_auth"),
      logger: createLogger({ write: () => undefined }),
    }).$context;
    expect(context.sessionConfig).toMatchObject({ expiresIn: 7 * 24 * 60 * 60, updateAge: 24 * 60 * 60 });
    // Set by Turfer itself, not left to what the library does by default.
    expect(context.options.session).toMatchObject({ expiresIn: 7 * 24 * 60 * 60, updateAge: 24 * 60 * 60 });

    const short = (await signIn(app, google, owner, new Browser(), {}, notStaying)).browser;
    await env.owner.query(`update auth.session set "expiresAt" = now() + interval '1 hour' where token = $1`, [sessionToken(short)]);
    const before = (await rowOf(short))?.expiresAt.getTime();
    expect(await signedIn(app, short)).toBe(true);

    expect((await rowOf(short))?.expiresAt.getTime()).toBe(before);
  });
});

// The start of the server ends the sessions of every account that may not
// get in (index.ts); here the function itself, on the database of the tests.
describe("ending the sessions of accounts that may not get in", () => {
  it("ends those without an admitted Google sub, and only those", async () => {
    const { browser } = await signIn(app, google, owner);
    const theirs = (await signIn(appFor(stranger.sub), google, stranger)).browser;
    const logged: unknown[] = [];

    const ended = await endSessionsNotAdmitted(env.pool("turfer_auth"), new Set([owner.sub]), { info: (fields: unknown) => void logged.push(fields) });

    expect(ended).toBeGreaterThanOrEqual(1);
    expect(await everything()).toContain(sessionToken(browser));
    expect(await everything()).not.toContain(sessionToken(theirs));
    expect(JSON.stringify(logged)).not.toContain(stranger.sub);
  });
});

// A session whose browser forgot its cookie is never read again, and the
// library removes an expired session only when it reads it. So each new
// session takes the ended ones of its own account away, in one statement.
describe("ended sessions", () => {
  it("go when the same account signs in again, and those of another account stay", async () => {
    const first = (await signIn(app, google, owner, new Browser(), {}, { return_to: "/app" })).browser;
    const theirs = (await signIn(appFor(stranger.sub), google, stranger, new Browser(), {}, { return_to: "/app" })).browser;
    const userOf = async (email: string) =>
      (await env.owner.query<{ id: string }>(`select id from auth."user" where email = $1`, [email])).rows[0]?.id;
    const add = async (email: string, stay: boolean, created: string, expires: string) => {
      const id = randomUUID();
      await env.owner.query(
        `insert into auth.session (id, "expiresAt", token, "createdAt", "updatedAt", "userId", "staySignedIn")
          values ($1, now() + $2::interval, $3, now() - $4::interval, now(), $5, $6)`,
        [id, expires, randomUUID(), created, await userOf(email), stay],
      );
      return id;
    };
    const expired = await add(owner.email, true, "8 days", "-1 day");
    const pastADay = await add(owner.email, false, "25 hours", "1 hour");
    const pastAMonth = await add(owner.email, true, "31 days", "3 days");
    const live = await add(owner.email, true, "29 days", "3 days");
    const othersExpired = await add(stranger.email, true, "8 days", "-1 day");
    const exists = async (id: string) => (await env.owner.query(`select 1 from auth.session where id = $1`, [id])).rows.length === 1;

    await signIn(app, google, owner, new Browser(), {}, { return_to: "/app" });

    expect([await exists(expired), await exists(pastADay), await exists(pastAMonth)]).toEqual([false, false, false]);
    expect([await exists(live), await exists(othersExpired)]).toEqual([true, true]);
    expect(await signedIn(app, first)).toBe(true);
    expect((await env.owner.query(`select 1 from auth.session where token = $1`, [sessionToken(theirs)])).rows).toHaveLength(1);
  });

  // The clearing is housekeeping: when it fails, as when Postgres ends the
  // connection, the sign-in still succeeds, and the log has only the code.
  it("never stop a sign-in when they cannot be cleared", async () => {
    const logged: string[] = [];
    const failing = { query: () => Promise.reject(Object.assign(new Error("terminating connection, invented.example"), { code: "57P01" })) };
    const options = authOptions({
      config: testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth") }),
      pool: failing as unknown as Parameters<typeof authOptions>[0]["pool"],
      logger: createLogger({ write: (line) => void logged.push(line) }),
    });

    await expect(options.databaseHooks.session.create.after({ id: "invented", userId: "invented" } as never)).resolves.toBeUndefined();
    expect(logged.join("")).toContain('"code":"57P01"');
    expect(logged.join("")).not.toContain("invented.example");
  });
});

// Two requests of one browser read the same session, and the first ends it
// (its limit, or its account) after the library moved it on. The second
// then finds no row to move on, and the library refuses with a 401 of its
// own. That is a request without a session: unauthenticated, as every other
// (api/client.md, part 6), never bad_request.
describe("a session that ends while another request reads it", () => {
  it("is a request without a session, and its cookies expire", async () => {
    const { browser } = await signIn(app, google, owner, new Browser(), {}, { return_to: "/app", stay_signed_in: true });
    const token = sessionToken(browser);
    // Due to move on: the library updates the row at the next read.
    await env.owner.query(`update auth.session set "expiresAt" = now() + interval '5 days' where token = $1`, [token]);
    // A pool for the library that ends the session right before it is moved on.
    const pool = env.pool("turfer_auth");
    const ending = new Proxy(pool, {
      get(target, property, receiver) {
        if (property !== "connect") return Reflect.get(target, property, receiver) as unknown;
        return async () => {
          const client = await target.connect();
          const query = client.query.bind(client) as (text: unknown, values?: unknown) => Promise<unknown>;
          return new Proxy(client, {
            get(inner, name, innerReceiver) {
              if (name !== "query") return Reflect.get(inner, name, innerReceiver) as unknown;
              return async (text: unknown, values?: unknown) => {
                if (typeof text === "string" && /^update "auth"\."session"/i.test(text)) {
                  await env.owner.query("delete from auth.session where token = $1", [token]);
                }
                return query(text, values);
              };
            },
          });
        };
      },
    });
    const config = testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth") });
    const auth = createAuth({ config, pool: ending, logger: createLogger({ write: () => undefined }) });
    const sessions = { auth, pool, admitted: new Set([owner.sub]), log: createLogger({ write: () => undefined }) };
    const probe = fastify();
    probe.get("/probe", async (request, reply) => ({ signed_in: (await sessionOf(sessions, request, reply)) !== null }));

    const answer = await probe.inject({ method: "GET", url: "/probe", headers: browser.headers() });
    await probe.close();

    expect(answer.statusCode).toBe(200);
    expect(answer.json<unknown>()).toEqual({ signed_in: false });
    expectEndedCookies(answer);
    expect(await everything()).not.toContain(token);
  });
});

// Finding M1 of the D2 review of step 3.8b: the list of Google accounts that
// may get in is asked at every request with a session, not only when an
// account signs in. A sub taken out of the configuration ends its sessions
// at their next request, for good.
describe("a session whose Google account may not get in any more", () => {
  it("ends at its next request, and stays ended where the account is allowed again", async () => {
    const { browser } = await signIn(app, google, owner, new Browser(), {}, { return_to: "/app", stay_signed_in: true });
    const token = sessionToken(browser);
    // The whole signed cookie, as the browser had it, to try again later.
    const kept = copyOf(browser);
    const later = appFor(stranger.sub);
    const before = lines.length;

    const me = await later.inject({ method: "GET", url: "/v1/me", headers: browser.headers() });
    browser.take(me);

    expect(me.statusCode).toBe(401);
    expectEndedCookies(me);
    expect(me.json<unknown>()).toEqual({ code: "unauthenticated" });
    expect(await everything()).not.toContain(token);
    expect(browser.jar.has(sessionCookie)).toBe(false);
    const ended = lines.slice(before).map((line) => JSON.parse(line) as Record<string, unknown>).find((line) => line["msg"] === "A session ended");
    expect(ended).toMatchObject({ reason: "account" });
    expect(lines.slice(before).join("")).not.toContain(token);

    expect(await signedIn(app, kept)).toBe(false);
  });

  it("ends on the question whether anyone is signed in, too", async () => {
    const { browser } = await signIn(app, google, owner);
    const kept = copyOf(browser);

    expect(await signedIn(appFor(stranger.sub), browser)).toBe(false);
    expect(await everything()).not.toContain(sessionToken(kept));
    expect(await signedIn(app, kept)).toBe(false);
  });
});

describe("a write from another site", () => {
  it("is refused before it reaches sign-in, and the session stays", async () => {
    const { browser } = await signIn(app, google, owner);

    for (const headers of [{ origin: "https://elsewhere.example" }, { origin: "null" }, {}]) {
      const out = await app.inject({ method: "POST", url: "/v1/auth/sign-out", headers: browser.headers(headers) });
      expect(out.statusCode).toBe(403);
      expect(out.json<unknown>()).toEqual({ code: "origin_not_allowed" });
      expect(out.headers["content-security-policy"]).toBeDefined();
    }
    expect(await signedIn(app, browser)).toBe(true);
  });

  // Review of phase 3, which could not tell whether the Origin or the type of
  // the body stopped a sign-out from another site: a body of JSON, with the
  // session's cookie, is refused just the same, and so is a write of the API.
  it("is refused with a body of JSON and the session's cookie as well", async () => {
    const { browser } = await signIn(app, google, owner);
    const foreign = browser.headers({ origin: "https://evil.example", "content-type": "application/json" });

    const out = await app.inject({ method: "POST", url: "/v1/auth/sign-out", headers: foreign, payload: {} });
    const write = await app.inject({ method: "PUT", url: "/v1/me", headers: foreign, payload: { theme: "dark", base_version: 1 } });

    expect([out.statusCode, out.json()]).toEqual([403, { code: "origin_not_allowed" }]);
    expect([write.statusCode, write.json()]).toEqual([403, { code: "origin_not_allowed" }]);
    expect(await signedIn(app, browser)).toBe(true);
  });

  // Finding L17 of the D2 review of step 3.8b: behind Turfer's own check,
  // the library refuses it too, also in a run of vitest
  // (tests/http/auth-endpoints.test.ts).
  it("is refused by the library itself as well, straight at its handler", async () => {
    const { browser } = await signIn(app, google, owner);
    const library = createAuth({
      config: testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth") }),
      pool: env.pool("turfer_auth"),
      logger: createLogger({ write: () => undefined }),
    });

    const answer = await library.handler(
      new Request(`${origin}${authBasePath}/sign-out`, {
        method: "POST",
        headers: browser.headers({ origin: "https://elders.example", "content-type": "application/json" }),
        body: "{}",
      }),
    );

    expect(answer.status).toBe(403);
    expect(((await answer.json()) as { code?: unknown }).code).toBe("INVALID_ORIGIN");
    expect(answer.headers.getSetCookie()).toEqual([]);
    expect(await signedIn(app, browser)).toBe(true);
  });

  it("cannot start a sign-in", async () => {
    const start = await app.inject({
      method: "POST",
      url: "/v1/auth/sign-in/social",
      headers: { origin: "https://elsewhere.example" },
    });

    expect(start.statusCode).toBe(403);
    expect(start.cookies).toEqual([]);
  });

  it.each(["PUT", "PATCH", "DELETE"] as const)("is refused for %s too, also where nothing lives", async (method) => {
    const response = await app.inject({ method, url: "/v1/rides/anything", headers: { origin: "https://elsewhere.example" } });

    expect(response.statusCode).toBe(403);
    expect(response.json<unknown>()).toEqual({ code: "origin_not_allowed" });
  });

  it("does not touch reading", async () => {
    const response = await app.inject({ method: "GET", url: "/v1/session", headers: { origin: "https://elsewhere.example" } });

    expect(response.statusCode).toBe(200);
  });
});

// The same agreement as a registration with e-mail and password (step 4.1):
// a first sign-in with Google makes an account only when the page sent the
// two yeses with its start. They ride in the encrypted state of the sign-in,
// so nobody can add them on the way back.
describe("the agreement at a first sign-in with Google", () => {
  const newcomer = (n: number): Identity => ({ sub: `10000000000000000006${String(n)}`, email: `newcomer${String(n)}@example.test`, name: "Invented" });
  const rowOf = async (email: string) =>
    (await env.owner.query<Record<string, unknown>>(`select "termsVersion", "termsAcceptedAt" from auth."user" where email = $1`, [email])).rows[0];

  it("makes no account without the two yeses, says terms_not_accepted, and leaves no trace", async () => {
    const identity = newcomer(1);
    const before = await counts();

    const { back, browser } = await signIn(appFor(identity.sub), google, identity, new Browser(), {}, { return_to: "/app/rides" }, { agreed: false });

    expect(back.headers.location).toBe("/app/rides?error=terms_not_accepted&error_description=terms_not_accepted");
    expect(browser.jar.has(sessionCookie)).toBe(false);
    expect(await counts()).toEqual(before);
    expect(await everything()).not.toContain(identity.email);
  });

  it.each([
    ["only the terms", { accepted_terms: true }],
    ["only the age", { at_least_13: true }],
    ["yeses as text", { accepted_terms: "true", at_least_13: "true" }],
    ["noes", { accepted_terms: false, at_least_13: false }],
  ])("counts %s as no agreement", async (_case, sent) => {
    const identity = newcomer(2);
    const before = await counts();

    const { browser } = await signIn(appFor(identity.sub), google, identity, new Browser(), {}, { return_to: "/app", ...sent }, { agreed: false });

    expect(browser.jar.has(sessionCookie)).toBe(false);
    expect(await counts()).toEqual(before);
  });

  it("keeps the version of the terms and the time of a new account, and never answers them", async () => {
    const identity = newcomer(3);
    const made = appFor(identity.sub);
    const before = Date.now();

    const { browser } = await signIn(made, google, identity);
    const row = await rowOf(identity.email);
    const me = await made.inject({ method: "GET", url: "/v1/me", headers: browser.headers() });

    expect(row?.["termsVersion"]).toBe("concept-2026-12");
    expect((row?.["termsAcceptedAt"] as Date).getTime()).toBeGreaterThanOrEqual(before - 1_000);
    expect(me.body).not.toContain("concept-2026-12");
    expect(me.body).not.toMatch(/terms/i);
  });

  // The version of the terms rides in the same encrypted state as the two
  // yeses, the server's own at the start. The way back records an agreement
  // only to the version the server holds then, so a rollout of new terms
  // while someone is at Google records no agreement to them (Change Stack
  // of CodeRabbit on turfer#114). The version a page showed before its start
  // is not sent yet: the page shows no text of the terms until step 7.1. The
  // start is made to carry another version here, as a server of before such
  // a rollout would have.
  function startingWith(version: string | undefined): (handler: Auth["handler"]) => Auth["handler"] {
    return (handler) => async (request) => {
      if (request.method !== "POST" || !new URL(request.url).pathname.endsWith("/sign-in/social")) return handler(request);
      const body = (await request.json()) as { additionalData: Record<string, unknown> };
      if (version === undefined) delete body.additionalData["termsVersion"];
      else body.additionalData["termsVersion"] = version;
      const headers = new Headers(request.headers);
      headers.delete("content-length");
      return handler(new Request(request.url, { method: "POST", headers, body: JSON.stringify(body) }));
    };
  }

  it.each([
    ["another version", "an-older-version"],
    ["no version, as a start from before versions rode along", undefined],
  ])("makes no account when the state holds %s, says terms_changed, and leaves no trace", async (_case, version) => {
    const identity = newcomer(7);
    const before = await counts();

    const { back, browser } = await signIn(appFor(identity.sub, startingWith(version)), google, identity, new Browser(), {}, { return_to: "/app/register" });

    expect(back.headers.location).toBe("/app/register?error=terms_changed&error_description=terms_changed");
    expect(browser.jar.has(sessionCookie)).toBe(false);
    expect(await counts()).toEqual(before);
    expect(await everything()).not.toContain(identity.email);
  });

  // The hook that writes a new user asks for the version too, so that a
  // path past the gate still records no agreement to another version than
  // the start carried. Behind a gate that lets everyone through, only the
  // hook stands in the way.
  it("keeps no user agreed to another version, also behind a gate that lets everyone through", async () => {
    const options = authOptions({
      config: testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth"), GOOGLE_ALLOWED_SUB: newcomer(9).sub }),
      pool: env.pool("turfer_auth"),
      logger: createLogger({ write: () => undefined }),
    });
    const open = betterAuth({ ...options, user: { ...options.user, validateUserInfo: () => Promise.resolve(undefined) } });
    const round = async (identity: Identity, version: string) => {
      const start = await open.handler(
        new Request(`${origin}${authBasePath}/sign-in/social`, {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({ provider: "google", callbackURL: "/app", errorCallbackURL: "/app/register", additionalData: { agreedToTerms: true, termsVersion: version } }),
        }),
      );
      const cookie = start.headers
        .getSetCookie()
        .map((line) => line.split(";")[0])
        .join("; ");
      const state = new URL(((await start.json()) as { url: string }).url).searchParams.get("state") ?? "";
      const back = await open.handler(
        new Request(`${origin}${authBasePath}/callback/google?code=${google.codeFor(identity)}&state=${encodeURIComponent(state)}`, { headers: { cookie } }),
      );
      return back.headers.get("location") ?? "";
    };

    const older = newcomer(9);
    expect(await round(older, "an-older-version")).toMatch(/^\/app\/register\?error=/);
    expect(await rowOf(older.email)).toBeUndefined();
    expect(await round(older, termsVersion)).toBe("/app");
    expect((await rowOf(older.email))?.["termsVersion"]).toBe(termsVersion);
  });

  it("asks nothing of an account that exists, whatever version its state holds", async () => {
    const identity = newcomer(8);
    await signIn(appFor(identity.sub), google, identity);

    const { browser } = await signIn(appFor(identity.sub, startingWith("an-older-version")), google, identity);

    expect(browser.jar.has(sessionCookie)).toBe(true);
    expect((await rowOf(identity.email))?.["termsVersion"]).toBe(termsVersion);
  });

  it("asks nothing of an account that exists: it signs in without the yeses", async () => {
    const identity = newcomer(4);
    const made = appFor(identity.sub);
    await signIn(made, google, identity);

    const { browser } = await signIn(made, google, identity, new Browser(), {}, undefined, { agreed: false });

    expect(browser.jar.has(sessionCookie)).toBe(true);
  });

  // The language of the mails chosen on the screen to register holds for
  // Google too: it rides in the same encrypted state as the two yeses (the
  // first external review of turfer#117). Only a new account takes it.
  it("gives a new account the language chosen at the start of its registration, and keeps it when the account signs in again", async () => {
    const identity = newcomer(5);
    const made = appFor(identity.sub);
    const localeOf = async () =>
      (await env.owner.query<{ locale: string }>(`select locale from auth."user" where email = $1`, [identity.email])).rows[0]?.locale;

    await signIn(made, google, identity, new Browser(), {}, { return_to: "/app", locale: "fr" });
    expect(await localeOf()).toBe("fr");

    await signIn(made, google, identity, new Browser(), {}, { return_to: "/app", locale: "de" });
    expect(await localeOf()).toBe("fr");
  });

  it("counts a language Turfer does not write as none: Dutch", async () => {
    const identity = newcomer(6);

    await signIn(appFor(identity.sub), google, identity, new Browser(), {}, { return_to: "/app", locale: "xx" });

    expect((await env.owner.query<{ locale: string }>(`select locale from auth."user" where email = $1`, [identity.email])).rows[0]?.locale).toBe("nl");
  });

  it("still refuses a Google account that may not get in, with its own code, also with the yeses", async () => {
    const { back } = await signIn(app, google, stranger);

    expect(new URL(back.headers.location ?? "", origin).searchParams.get("error")).toBe("account_not_allowed");
  });
});

// Regression test 4 of step 2.4, with a password account made by hand: a
// registration of step 4.1 is unconfirmed, and confirming comes with 4.2.
describe("an account with the same e-mail address", () => {
  async function passwordAccount(email: string) {
    const userId = randomUUID();
    await env.pool("turfer_auth").query(
      `insert into auth."user" (id, name, email, "emailVerified", "profileId") values ($1, 'Invented', $2, true, $3)`,
      [userId, email, randomUUID()],
    );
    await env.pool("turfer_auth").query(
      `insert into auth.account (id, "accountId", "providerId", "userId", password, "updatedAt")
       values ($1, $2, 'credential', $2, 'invented-hash', now())`,
      [randomUUID(), userId],
    );
    return userId;
  }

  const providersOf = async (userId: string) =>
    (await env.owner.query<Record<string, unknown>>(`select "providerId" from auth.account where "userId" = $1`, [userId])).rows;

  it("is not linked to Google, also not for the account that may sign in", async () => {
    const email = "linked-by-address@example.test";
    const userId = await passwordAccount(email);
    const allowed = appFor("100000000000000000077");

    const { back, browser } = await signIn(allowed, google, { sub: "100000000000000000077", email, name: "Invented" });

    expect(new URL(back.headers.location ?? "", origin).searchParams.get("error")).toBe("account_not_linked");
    expect(browser.jar.has(sessionCookie)).toBe(false);
    expect(await providersOf(userId)).toEqual([{ providerId: "credential" }]);
  });

  // Why the setting stays: without it the library hands the account to whoever
  // signs in with Google on its address.
  it("is linked by the library's default setting, which Turfer does not use", async () => {
    const email = "linked-by-default@example.test";
    const userId = await passwordAccount(email);
    const sub = "100000000000000000078";
    const options = authOptions({
      config: testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth"), GOOGLE_ALLOWED_SUB: sub }),
      pool: env.pool("turfer_auth"),
      logger: createLogger({ write: () => undefined }),
    });
    const library = betterAuth({ ...options, account: { ...options.account, accountLinking: {} } });
    const plain = fastify();
    addAuthRoutes(plain, library as unknown as Auth, origin);

    const { back, browser } = await signIn(plain, google, { sub, email, name: "Invented" });
    await plain.close();

    expect(back.headers.location).toBe("/app");
    expect(browser.jar.has(sessionCookie)).toBe(true);
    expect((await providersOf(userId)).map((row) => row["providerId"]).sort()).toEqual(["credential", "google"]);
  });
});

describe("the auth tables", () => {
  // From step 2.5: migration 0002 holds the tables as Better Auth generated
  // them. If an update or a setting wants more, a new migration comes first.
  it("leave Better Auth nothing to add or change", async () => {
    const warnings: string[] = [];
    const options = authOptions({
      config: testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth") }),
      pool: env.pool("turfer_auth"),
      logger: createLogger({ write: () => undefined }),
    });
    const plan = await getMigrations({
      ...options,
      logger: { level: "warn", log: (level, message) => void (level !== "debug" && warnings.push(message)) },
    });

    expect(plan.toBeCreated).toEqual([]);
    expect(plan.toBeAdded).toEqual([]);
    expect(plan.toBeAddedIndexes).toEqual([]);
    expect(plan.schemaProblems).toEqual([]);
    expect(warnings).toEqual([]);
  });

  // Regression test 12 of step 2.4.
  it("all live in the schema auth, none in public", async () => {
    const found = await env.owner.query<Record<string, unknown>>(
      `select table_schema, table_name from information_schema.tables
       where table_name in ('user', 'session', 'account', 'verification', 'twoFactor')`,
    );

    expect(found.rows.map((row) => row["table_schema"])).toEqual(found.rows.map(() => "auth"));
    expect(found.rows).toHaveLength(5);
  });

  // Regression test 9 of step 2.4: the admin is known by a sub from the
  // configuration (step 5.2), never by a column in the database.
  it("have no role or admin column, and one account per provider and sub", async () => {
    const columns = await env.owner.query<Record<string, unknown>>(
      `select column_name from information_schema.columns where table_schema = 'auth' and table_name = 'user'`,
    );
    const user = await env.owner.query<Record<string, unknown>>(`select id from auth."user" limit 1`);
    const twice = env.pool("turfer_auth").query(
      `insert into auth.account (id, "accountId", "providerId", "userId", "updatedAt") values ($1, $2, 'google', $3, now())`,
      [randomUUID(), owner.sub, user.rows[0]?.["id"]],
    );

    expect(columns.rows.map((row) => row["column_name"]).filter((name) => /role|admin/i.test(String(name)))).toEqual([]);
    await expect(twice).rejects.toMatchObject({ code: "23505" });
  });
});

describe("the keys", () => {
  it("store an identifier with the HMAC key, never as it is", async () => {
    const config = testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth") });
    const auth = createAuth({ config, pool: env.pool("turfer_auth"), logger: createLogger({ write: () => undefined }) });
    const context = await auth.$context;
    const identifier = "invented-identifier-for-a-code";

    await context.internalAdapter.createVerificationValue({
      identifier,
      value: "invented",
      expiresAt: new Date(Date.now() + 60_000),
    });
    const stored = await env.owner.query<Record<string, unknown>>(`select identifier from auth.verification`);

    expect(stored.rows.map((row) => row["identifier"])).toEqual([keyedHash(config.AUTH_HMAC_KEY, "identifier", identifier)]);
    expect(await everything()).not.toContain(identifier);
    expect((await context.internalAdapter.findVerificationValue(identifier))?.value).toBe("invented");
    await env.owner.query("delete from auth.verification");
  });

  it("sign the session with the server secret of the configuration", async () => {
    const config = testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth") });
    const context = await createAuth({ config, pool: env.pool("turfer_auth"), logger: createLogger({ write: () => undefined }) })
      .$context;

    expect(context.secret).toBe(config.AUTH_SERVER_SECRET);
    expect(context.options.telemetry).toEqual({ enabled: false });
  });
});

describe("the log of sign-in", () => {
  it("goes through Turfer's logger, never to the console", async () => {
    const console = ["log", "info", "warn", "error", "debug"].map((name) =>
      vi.spyOn(globalThis.console, name as "log").mockImplementation(() => undefined),
    );
    const before = lines.length;
    // Counted before the spies go: putting one back also forgets its calls,
    // and the check after it could never fail.
    let calls: number[] | undefined;
    try {
      await app.inject({ method: "GET", url: "/v1/auth/callback/google?code=invented&state=invented" });
      await signIn(app, google, stranger);
    } finally {
      calls = console.map((spy) => spy.mock.calls.length);
      for (const spy of console) spy.mockRestore();
    }

    expect(calls).toEqual([0, 0, 0, 0, 0]);
    expect(lines.slice(before).some((line) => (JSON.parse(line) as { module?: string }).module === "auth")).toBe(true);
    expect(lines.join("")).not.toContain(stranger.email);
  });

  // An error the library did not expect, here a refused write of a session,
  // it wrote whole to the console itself, past the logger that masks, with
  // the values of a row in its detail (turfer-ops#130). Now Turfer answers it
  // as the library did, and the log has only its code.
  it("writes an error of the database nowhere but in the log, as its code", async () => {
    const invented = "row.value.130@example.test";
    await env.owner.query(
      `create function auth.refuse_session() returns trigger language plpgsql as $$ begin raise exception 'refused' using errcode = '23514', detail = 'Failing row contains (${invented})'; end $$`,
    );
    await env.owner.query(`create trigger refuse_session before insert on auth.session for each row execute function auth.refuse_session()`);
    const console = ["log", "info", "warn", "error", "debug"].map((name) =>
      vi.spyOn(globalThis.console, name as "log").mockImplementation(() => undefined),
    );
    const before = lines.length;
    let back: LightMyRequestResponse | undefined;
    // Counted before the spies go, as above.
    let calls: number[] | undefined;
    try {
      ({ back } = await signIn(app, google, owner));
    } finally {
      calls = console.map((spy) => spy.mock.calls.length);
      for (const spy of console) spy.mockRestore();
      await env.owner.query(`drop trigger refuse_session on auth.session`);
      await env.owner.query(`drop function auth.refuse_session()`);
    }

    expect([back?.statusCode, back?.json()]).toEqual([500, { code: "internal_error" }]);
    expect(calls).toEqual([0, 0, 0, 0, 0]);
    const written = lines.slice(before).join("\n");
    expect(written).toContain('"code":"23514"');
    expect(written).not.toContain(invented);
    expect(written).not.toContain("Failing row");
  });

  // What the lines of a whole round hold, after the masking: no address, no
  // code from Google and no piece of the session token or of Google's tokens
  // (tests/http/log-catcher.ts).
  it("holds no address, code or piece of a token after signing in with Google and out again", async () => {
    const before = lines.length;

    const { browser, code } = await signIn(app, google, owner, new Browser(), {}, { return_to: "/app/rides", stay_signed_in: true });
    const signed = decodeURIComponent(browser.jar.get(sessionCookie) ?? "");
    const token = sessionToken(browser);
    await app.inject({ method: "GET", url: "/v1/me", headers: browser.headers() });
    await signOut(app, browser);

    expect(lines.length).toBeGreaterThan(before);
    expectCleanLog(lines.slice(before), {
      addresses: [owner.email],
      codes: [code],
      tokens: [token, signed, "invented-access-token", "invented-refresh-token"],
    });
  });

  it("fails the check of the log for an address, a code or a piece of a token", () => {
    // Made up, and put together at runtime, so that the file holds no token.
    const token = ["0123456789", "abcdefghij", "klmnopqrstuv"].join("");

    expect(() => expectCleanLog(['{"msg":"for owner@example.test"}'], { addresses: ["owner@example.test"] })).toThrow(/address/);
    expect(() => expectCleanLog(['{"url":"/x?c=owner%40example.test"}'], { addresses: ["owner@example.test"] })).toThrow(/address/);
    expect(() => expectCleanLog(['{"msg":"code 834201"}'], { codes: ["834201"] })).toThrow(/code/);
    expect(() => expectCleanLog([`{"msg":"cut ${token.slice(9, 21)}"}`], { tokens: [token] })).toThrow(/token/);
    expect(() => expectCleanLog([`{"msg":"cut ${token.slice(9, 20)}"}`], { tokens: [token] })).not.toThrow();
  });
});

// Step 3.5c: while registration is closed, a second Google account may get in
// as well, so that two accounts can be tried against each other in a browser
// on staging. Empty or absent means no second account. Every other account is
// refused as before, and leaves nothing behind.
describe("a second allowed account, in GOOGLE_ALLOWED_SUB_TWO", () => {
  const second: Identity = { sub: "100000000000000000002", email: "second@example.test", name: "Invented Second" };
  const third: Identity = { sub: "100000000000000000003", email: "third@example.test", name: "Invented Third" };

  // An app that also lets the second account in, on the app's own database
  // as well, so that the account can open its profile.
  let door: App;
  beforeAll(() => {
    const config = testConfig({
      DATABASE_URL: env.url("turfer_app"),
      AUTH_DATABASE_URL: env.url("turfer_auth"),
      GOOGLE_ALLOWED_SUB_TWO: second.sub,
    });
    door = buildApp({ logger: createLogger({ write: (line) => void lines.push(line) }), config });
    apps.push(door);
  });

  const profileOf = async (email: string) =>
    (await env.owner.query<{ profileId: string }>(`select "profileId" from auth."user" where email = $1`, [email])).rows[0]
      ?.profileId;

  it("is refused without the variable, and leaves no trace", async () => {
    const before = await counts();

    const { back, browser } = await signIn(app, google, second);

    expect(new URL(back.headers.location ?? "", origin).searchParams.get("error")).toBe("account_not_allowed");
    expect(browser.jar.has(sessionCookie)).toBe(false);
    expect(await counts()).toEqual(before);
    expect(await everything()).not.toContain(second.email);
    expect(await everything()).not.toContain(second.sub);
  });

  it("lets the second account in, with a user and a profile of its own", async () => {
    const { back, browser } = await signIn(door, google, second);

    expect(back.headers.location).toBe("/app");
    expect(browser.jar.has(sessionCookie)).toBe(true);
    expect(await signedIn(door, browser)).toBe(true);
    // The profile is made on first use.
    expect((await door.inject({ method: "GET", url: "/v1/me", headers: browser.headers({ origin }) })).statusCode).toBe(200);

    const mine = await profileOf(second.email);
    const owners = await profileOf(owner.email);
    const profiles = await env.owner.query<{ id: string }>(`select id from app.profile`);
    const accounts = await env.owner.query<Record<string, unknown>>(
      `select "providerId", "accountId" from auth.account where "accountId" = $1`,
      [second.sub],
    );

    expect(mine).toMatch(/^[0-9a-f-]{36}$/);
    expect(mine).not.toBe(owners);
    expect(profiles.rows.map((row) => row.id)).toContain(mine);
    expect(accounts.rows).toEqual([{ providerId: "google", accountId: second.sub }]);
  });

  it("lets the first account in next to it", async () => {
    const { back, browser } = await signIn(door, google, owner);

    expect(back.headers.location).toBe("/app");
    expect(await signedIn(door, browser)).toBe(true);
  });

  // keys.md: emptying the variable closes the second account. Since the
  // repair of M1 of the D2 review its sessions end at their next request.
  it("ends the sessions of the second account once the variable is empty again", async () => {
    const { browser } = await signIn(door, google, second, new Browser(), {}, { return_to: "/app", stay_signed_in: true });
    expect(await signedIn(door, browser)).toBe(true);
    const kept = copyOf(browser);

    expect(await signedIn(app, browser)).toBe(false);
    expect(await everything()).not.toContain(sessionToken(kept));
    expect(await signedIn(door, kept)).toBe(false);
  });

  it("still refuses any third account neatly, and leaves no trace", async () => {
    const before = await counts();

    const { back, browser } = await signIn(door, google, third);

    expect(back.statusCode).toBe(302);
    expect(new URL(back.headers.location ?? "", origin).searchParams.get("error")).toBe("account_not_allowed");
    expect(browser.jar.has(sessionCookie)).toBe(false);
    expect(await signedIn(door, browser)).toBe(false);
    expect(await counts()).toEqual(before);
    expect(await everything()).not.toContain(third.email);
    expect(await everything()).not.toContain(third.sub);
  });

  // Without a second account the variable is undefined, and so is the sub of
  // a profile that has none: the two must never count as a match.
  it.each([
    ["without", undefined],
    ["with", second.sub],
  ])("never lets a Google profile without a sub in, %s a second account", async (_, two) => {
    const options = authOptions({
      config: testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth"), ...(two ? { GOOGLE_ALLOWED_SUB_TWO: two } : {}) }),
      pool: env.pool("turfer_auth"),
      logger: createLogger({ write: () => undefined }),
    });
    const check = (profile: Record<string, unknown>) =>
      options.user.validateUserInfo(
        { user: {}, source: { action: "sign-in", method: "oauth", oauth: { providerId: "google", profile } } },
        undefined as never,
      );

    expect(await check({})).toEqual({ error: "account_not_allowed" });
    expect(await check({ sub: undefined })).toEqual({ error: "account_not_allowed" });
    expect(await check({ sub: owner.sub })).toBeUndefined();
  });

  // The gate on its own: a new account of an admitted sub, without the two
  // yeses in the state of the sign-in, is refused with its own code.
  it("asks a new account of an admitted sub for the agreement", async () => {
    const options = authOptions({
      config: testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth") }),
      pool: env.pool("turfer_auth"),
      logger: createLogger({ write: () => undefined }),
    });
    const created = await options.user.validateUserInfo(
      { user: {}, source: { action: "create-user", method: "oauth", oauth: { providerId: "google", profile: { sub: owner.sub } } } },
      undefined as never,
    );

    expect(created).toEqual({ error: "terms_not_accepted" });
  });
});

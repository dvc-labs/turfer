// Registration with e-mail and password (step 4.1), against a real Postgres
// and the real app: the gate of the setting registration and the
// invitations, the same answer and time for every address, the check of
// breaches, the hashing of passwords and its limit, the sessions of an
// account with a password, the clearing of lapsed registrations and the
// log. The check of breaches is played here (pwned), so no request leaves
// the machine. Made-up addresses and passwords only.
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp, type App } from "../../apps/server/src/app.ts";
import { betterAuth } from "better-auth";
import { type Auth, authOptions, createAuth, passwordSettingPaths } from "../../apps/server/src/auth/auth.ts";
import { type HashWork, hashingBounds, passwordHashing } from "../../apps/server/src/auth/passwords.ts";
import { endSessionsNotAdmitted } from "../../apps/server/src/auth/sessions.ts";
import { passwordCheckRetryAfter, passwordCheckTimeoutMs, registrationBounds, signUpBodyLimit, signUpFloorMs } from "../../apps/server/src/auth/sign-up.ts";
import { clearLapsed } from "../../apps/server/src/auth/gate.ts";
import { installOutgoingFetch } from "../../apps/server/src/http/outgoing.ts";
import { createLogger } from "../../apps/server/src/logger.ts";
import { securityHeaders } from "../../apps/server/src/web/security-headers.ts";
import { inventedEnv, testConfig } from "../config-fixture.ts";
import { authRecorder, expectPostsBuiltByTurfer } from "../http/auth-recorder.ts";
import { paddedRange, rangePadding } from "../http/breach-range.ts";
import { expectCleanLog } from "../http/log-catcher.ts";
import { sameAnswer, shapeOf } from "../http/same-answer.ts";
import { Browser, type Identity, fakeGoogle, origin, signIn } from "./google.ts";
import { type Env, freshDatabase } from "./harness.ts";

const sessionCookie = "__Host-turfer.session_token";
const password = "correct horse battery staple";
const leakedPhrase = "an invented phrase from a breach";
// The check of breaches looks a text up by its SHA-1 (k-anonymity): the
// stand-in below needs it to answer a range, and the tests to see what left.
const sha1Of = (text: string) => createHash("sha1").update(text).digest("hex").toUpperCase();

// The check of breaches, played: it answers a range of SHA-1 suffixes as the
// real service does, with padding rows of count 0, and remembers what it was
// asked. It knows a request by its path, /range/ and five hex digits; any
// other request goes to Google's stand-in.
// Besides a range, it can be down, silent, or give an answer that is no
// range: each must leave nothing set (M1 of the second external review of
// turfer#114).
const unusableRanges = {
  empty: () => new Response("", { headers: { "content-type": "text/plain" } }),
  page: () => new Response(`<!doctype html><title>Maintenance</title>${"<p>Back soon</p>\n".repeat(900)}`, { headers: { "content-type": "text/html" } }),
  short: () => new Response(paddedRange([], rangePadding - 1), { headers: { "content-type": "text/plain" } }),
  json: () => new Response('{"error":"rate limited"}', { headers: { "content-type": "text/plain" } }),
  "no content": () => new Response(null, { status: 204 }),
} as const satisfies Record<string, () => Response>;
type Unusable = keyof typeof unusableRanges;

function fakePwned() {
  const asked: { url: URL; headers: Headers }[] = [];
  const breached = new Set([sha1Of(leakedPhrase)]);
  let mode: "answers" | "down" | "silent" | Unusable = "answers";
  const isRange = (url: URL) => /^\/range\//.test(url.pathname);
  const answer = (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    asked.push({ url, headers: new Headers(request.headers) });
    if (mode === "down") return Promise.resolve(new Response("unavailable", { status: 503 }));
    if (mode === "silent") {
      return new Promise((_resolve, reject) => {
        if (request.signal.aborted) reject(request.signal.reason as Error);
        request.signal.addEventListener("abort", () => reject(request.signal.reason as Error));
      });
    }
    if (mode !== "answers") return Promise.resolve(unusableRanges[mode]());
    const prefix = url.pathname.slice("/range/".length);
    const rows = [...breached].filter((hash) => hash.startsWith(prefix)).map((hash) => `${hash.slice(5)}:42`);
    return Promise.resolve(new Response(paddedRange(rows), { headers: { "content-type": "text/plain" } }));
  };
  return { asked, isRange, answer, set: (next: typeof mode) => (mode = next) };
}

let env: Env;
let app: App;
const google = fakeGoogle();
const pwned = fakePwned();
const lines: string[] = [];
const apps: App[] = [];

interface AppOptions {
  hashWork?: HashWork;
  readRegistration?: () => Promise<"open" | "invite_only" | "closed">;
  watchAuth?: (handler: Auth["handler"]) => Auth["handler"];
  database?: string;
  allowedSub?: string;
}

function appWith({ hashWork, readRegistration, watchAuth, database = env.url("turfer_app"), allowedSub = inventedEnv.GOOGLE_ALLOWED_SUB }: AppOptions = {}) {
  const config = testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth"), DATABASE_URL: database, GOOGLE_ALLOWED_SUB: allowedSub });
  const made = buildApp({
    logger: createLogger({ write: (line) => void lines.push(line) }),
    config,
    ...(hashWork ? { hashWork } : {}),
    ...(readRegistration ? { readRegistration } : {}),
    ...(watchAuth ? { watchAuth } : {}),
  });
  apps.push(made);
  return made;
}

// The library on its own, for what Turfer does not serve yet: signing in
// with the password (step 4.2) to try the sessions of such an account.
function library(registration: "open" | "invite_only" | "closed" = "closed"): Auth {
  return createAuth({
    config: testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth") }),
    pool: env.pool("turfer_auth"),
    logger: createLogger({ write: () => undefined }),
    hashing: passwordHashing({ peppers: testConfig().PASSWORD_PEPPERS }),
    registration: () => Promise.resolve(registration),
  });
}

beforeAll(async () => {
  env = await freshDatabase();
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    return pwned.isRange(new URL(request.url)) ? pwned.answer(request) : google.base(request);
  });
  installOutgoingFetch();
  app = appWith();
});

afterAll(async () => {
  for (const made of apps) await made.close();
  vi.unstubAllGlobals();
  await env.drop();
});

beforeEach(() => {
  pwned.set("answers");
});

async function setRegistration(value: "open" | "invite_only" | "closed") {
  await env.owner.query(
    `insert into app.setting (key, value) values ('registration', to_jsonb($1::text)) on conflict (key) do update set value = excluded.value`,
    [value],
  );
}

// As the admin adds one: as the owner of the database (migrations.md).
async function invite(address: string, lapsed = false) {
  await env.owner.query(
    lapsed
      ? `insert into auth.invitation (address, invited_at, expires_at) values ($1, now() - interval '31 days', now() - interval '1 day')`
      : `insert into auth.invitation (address) values ($1)`,
    [address],
  );
}

// Lets held hashes go until every registration placed has its answer.
async function releaseUntil(placed: Promise<unknown>[], waiting: (() => void)[]) {
  let done = false;
  const all = Promise.all(placed).then(() => (done = true));
  while (!done) {
    waiting.splice(0).forEach((release) => release());
    await sleep(5);
  }
  await all;
}

let made = 0;
const fresh = (name = "turfer") => `${name}.${String(++made)}@example.test`;

const registration = (email: string, extra: Record<string, unknown> = {}) => ({
  email,
  password,
  locale: "nl",
  accepted_terms: true,
  at_least_13: true,
  ...extra,
});

function register(target: App, body: unknown, url = "/v1/auth/sign-up/email"): Promise<LightMyRequestResponse> {
  return target.inject({ method: "POST", url, headers: { origin, "content-type": "application/json" }, payload: body as object });
}

// Until clearing waits for a row that an open transaction holds.
async function waitingForALock() {
  for (let tries = 0; tries < 400; tries++) {
    const { rows } = await env.owner.query(
      `select 1 from pg_stat_activity where datname = current_database() and usename = 'turfer_auth' and wait_event_type = 'Lock'`,
    );
    if (rows.length > 0) return;
    await sleep(5);
  }
  throw new Error("clearing never waited for the row");
}

async function userOf(email: string) {
  return (
    await env.owner.query<Record<string, unknown>>(
      `select u.*, a.password, a."providerId" from auth."user" u left join auth.account a on a."userId" = u.id where u.email = $1`,
      [email],
    )
  ).rows;
}

async function rowCounts() {
  const { rows } = await env.owner.query<{ users: number; accounts: number; sessions: number }>(
    `select (select count(*)::int from auth."user") as users, (select count(*)::int from auth.account) as accounts,
            (select count(*)::int from auth.session) as sessions`,
  );
  return rows[0];
}

// Every kind of 503 carries the headers of every answer, no-store, and the
// Retry-After of a check of breaches that did not answer.
function expectHeadersOfARefusal(response: LightMyRequestResponse) {
  expect(response.headers["retry-after"]).toBe(String(passwordCheckRetryAfter));
  expect(response.headers["cache-control"]).toBe("no-store");
  for (const name of Object.keys(securityHeaders([]))) expect(response.headers[name], name).toBeDefined();
}

describe("registering with e-mail and password", () => {
  beforeAll(() => setRegistration("open"));

  it("makes an account in small letters, with a fixed name, its language and the terms it agreed to, and gives no session", async () => {
    const email = fresh("New.Turfer");
    const before = Date.now();

    const response = await register(app, registration(email, { locale: "fr" }));
    const [row] = await userOf(email.toLowerCase());

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ next: "confirm_address" });
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(row).toMatchObject({ email: email.toLowerCase(), name: "Turfer", image: null, emailVerified: false, locale: "fr", providerId: "credential" });
    expect(row?.["termsVersion"]).toBe("concept-2026-12");
    expect((row?.["termsAcceptedAt"] as Date).getTime()).toBeGreaterThanOrEqual(before - 1_000);
  });

  it("is built by Turfer: the library gets the address, the password, a fixed name, the language and the two yeses, without a query", async () => {
    const recorder = authRecorder();
    const watched = appWith({ watchAuth: recorder.watch });
    const email = fresh();
    const elsewhere = encodeURIComponent("//elders.example");

    const response = await register(
      watched,
      registration(email, { name: "<b>x</b>", image: "https://elders.example/x.png", callbackURL: "//elders.example", rememberMe: true, emailVerified: true }),
      `/v1/auth/sign-up/email?callbackURL=${elsewhere}`,
    );
    const [row] = await userOf(email);

    expect(response.statusCode).toBe(200);
    expectPostsBuiltByTurfer(recorder.requests, { "/sign-up/email": ["name", "email", "password", "locale", "accepted_terms", "at_least_13"] });
    expect(recorder.requests[0]?.body).toMatchObject({ name: "Turfer", email, locale: "nl" });
    expect(row).toMatchObject({ name: "Turfer", image: null, emailVerified: false });
  });

  it("answers with no cookie, token, address or user", async () => {
    const email = fresh();
    const response = await register(app, registration(email));

    expect(response.cookies).toEqual([]);
    expect(response.body).not.toContain(email);
    expect(response.body).not.toMatch(/token|user|id/i);
  });

  // Without both yeses nothing is kept, and the library is not even asked.
  it.each([
    ["no agreement", { accepted_terms: undefined }],
    ["a false agreement", { accepted_terms: false }],
    ["no declaration of age", { at_least_13: undefined }],
    ["yeses as text", { accepted_terms: "true", at_least_13: "true" }],
  ])("makes nothing with %s, and asks the library nothing", async (_case, changed) => {
    const recorder = authRecorder();
    const watched = appWith({ watchAuth: recorder.watch });
    const before = await rowCounts();

    const response = await register(watched, registration(fresh(), changed));

    expect(response.statusCode).toBe(400);
    expect(response.json<{ code: string }>().code).toBe("validation_failed");
    expect(recorder.requests).toEqual([]);
    expect(await rowCounts()).toEqual(before);
  });

  // Each limit of a password has a code of its own; wrong input is a 400,
  // never a 500.
  it.each([
    ["a password of 7 characters", { password: "1234567" }, "password_too_short"],
    ["a password of 129 characters", { password: "x".repeat(129) }, "password_too_long"],
    ["an address of 255 characters", { email: `${"a".repeat(64)}@${"b".repeat(61)}.${"c".repeat(61)}.${"d".repeat(62)}.test` }, "validation_failed"],
    ["an address with NUL", { email: "nul\u0000@example.test" }, "validation_failed"],
    ["an address with a line break", { email: "line@example.test\nBcc: other@example.test" }, "validation_failed"],
    ["a language that is no language of Turfer", { locale: "../../etc/passwd" }, "validation_failed"],
    ["a body that is no object", null, "validation_failed"],
  ])("refuses %s with its own code", async (_case, changed, code) => {
    const before = await rowCounts();

    const response = await register(app, changed === null ? [] : registration(fresh(), changed));

    expect([response.statusCode, response.json<{ code: string }>().code]).toEqual([400, code]);
    expect(await rowCounts()).toEqual(before);
  });

  // A registration has a body limit of its own (Beslissingen 2026-12-31), so
  // that what an answer holds while it waits for the floor stays small: the
  // largest registration Turfer takes fits with room to spare, and a larger
  // body is refused by its size or its number of values alone, before it is
  // read, for every address alike.
  it("takes the largest registration within its own body limit", async () => {
    const email = `${"a".repeat(64)}@${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(62)}.test`;
    expect(email.length).toBe(254);
    // 128 characters typed decomposed, 384 code points of three bytes: the
    // largest a browser sends.
    const sent = registration(email, { password: "\uD55C".normalize("NFD").repeat(128) });
    expect(Buffer.byteLength(JSON.stringify(sent))).toBeLessThan(signUpBodyLimit.bytes / 2);

    const response = await register(app, sent);

    expect([response.statusCode, response.json()]).toEqual([200, { next: "confirm_address" }]);
  });

  it.each([
    ["a body larger than its limit", { pad: "x".repeat(5 * 1024) }, 413, "payload_too_large"],
    ["a body with more values than its limit", { more: Array.from({ length: 30 }, () => 0) }, 400, "bad_request"],
  ])("refuses %s at once, by its size alone", async (_case, extra, status, code) => {
    const started = performance.now();

    const response = await register(app, { ...registration(fresh()), ...extra });

    expect([response.statusCode, response.json<{ code: string }>().code]).toEqual([status, code]);
    expect(performance.now() - started).toBeLessThan(signUpFloorMs);
  });

  // Two locks that each give a known address the answer of a new one and no
  // session: the library answers a known address so whenever either holds.
  // Pinned, so that neither goes back unseen (Voorwaarden bij Better Auth).
  it("keeps the settings that give no session and one answer for a known address", async () => {
    const { emailAndPassword } = (await library().$context).options;

    expect(emailAndPassword).toMatchObject({ enabled: true, requireEmailVerification: true, autoSignIn: false, minPasswordLength: 8, maxPasswordLength: 256 });
  });

  // Counted as Turfer counts it, in one spelling (NFC): 128 syllables typed
  // as 384 separate letters are 128 characters, and the library gets them
  // in that spelling, so its own count and the check of breaches agree.
  it("takes a password of 128 characters typed in decomposed letters", async () => {
    const email = fresh();
    const decomposed = "\u1100\u1161\u11a8".repeat(128);
    expect(decomposed.length).toBe(384);

    const response = await register(app, registration(email, { password: decomposed }));

    expect([response.statusCode, response.json()]).toEqual([200, { next: "confirm_address" }]);
    expect(await userOf(email)).toHaveLength(1);
  });

  it("keeps the password as Argon2id with the version of its pepper, never as typed", async () => {
    const email = fresh();
    await register(app, registration(email));
    const [row] = await userOf(email);

    expect(row?.["password"]).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1,k=1\$/);
    expect(JSON.stringify(await userOf(email))).not.toContain(password);
  });
});

describe("who may register", () => {
  const cases = [
    ["closed", "invited", false],
    ["closed", "not invited", false],
    ["invite_only", "invited", true],
    ["invite_only", "not invited", false],
    ["open", "invited", true],
    ["open", "not invited", true],
  ] as const;

  it.each(cases)("is settled by the gate: %s, an address that is %s, account %s", async (setting, kind, made) => {
    await setRegistration(setting);
    const email = fresh(kind.replace(" ", "-"));
    if (kind === "invited") await invite(email);
    const before = await rowCounts();

    const response = await register(app, registration(email));

    expect([response.statusCode, response.json()]).toEqual([200, { next: "confirm_address" }]);
    expect((await userOf(email)).length).toBe(made ? 1 : 0);
    if (!made) expect(await rowCounts()).toEqual(before);
  });

  // Closed, nothing can be made: a registration then asks neither the
  // library nor the database of sign-in anything, so that a wave of them
  // takes nothing from the sessions of those who are signed in.
  it("asks neither the library nor the database of sign-in anything while closed", async () => {
    await setRegistration("closed");
    const recorder = authRecorder();
    const watched = appWith({ watchAuth: recorder.watch });
    const lapsed = randomUUID();
    await env.owner.query(
      `insert into auth."user" (id, name, email, "emailVerified", "profileId", "createdAt") values ($1, 'Invented', $2, false, $3, now() - interval '2 days')`,
      [lapsed, fresh("lapsed-while-closed"), randomUUID()],
    );

    const response = await register(watched, registration(fresh()));

    expect([response.statusCode, response.json()]).toEqual([200, { next: "confirm_address" }]);
    expect(recorder.requests).toEqual([]);
    expect((await env.owner.query(`select 1 from auth."user" where id = $1`, [lapsed])).rows).toHaveLength(1);
    await env.owner.query(`delete from auth."user" where id = $1`, [lapsed]);
  });

  it("compares an invitation in small letters, and lets nobody in on one that lapsed", async () => {
    await setRegistration("invite_only");
    const invited = fresh("Invited.Capitals");
    const lapsed = fresh("lapsed");
    await invite(invited.toLowerCase());
    await invite(lapsed, true);

    await register(app, registration(invited));
    await register(app, registration(lapsed));

    expect(await userOf(invited.toLowerCase())).toHaveLength(1);
    expect(await userOf(lapsed)).toHaveLength(0);
  });

  it("refuses when the setting cannot be read, with the same answer", async () => {
    await setRegistration("open");
    const unreadable = new URL(env.url("turfer_app"));
    unreadable.pathname = "/no_such_database";
    const broken = appWith({ database: unreadable.toString() });
    const email = fresh();

    const response = await register(broken, registration(email));

    expect([response.statusCode, response.json()]).toEqual([200, { next: "confirm_address" }]);
    expect(await userOf(email)).toHaveLength(0);
  });

  // Two locks, each tried on its own: the gate asks for both yeses, and so
  // does the hook that writes the new user, so that a path past the gate
  // still makes nothing.
  it("is shut without both yeses by the gate and by the hook that writes the user, each on its own", async () => {
    await setRegistration("open");
    const options = (await library("open").$context).options;
    const gate = options.user?.validateUserInfo;
    const hook = options.databaseHooks?.user?.create?.before;
    const user = { email: fresh(), name: "Turfer", emailVerified: false, createdAt: new Date(), updatedAt: new Date() };
    const asked = (body: unknown) => ({ path: "/sign-up/email", body }) as never;

    expect(await gate?.({ user, source: { action: "create-user", method: "email-password" } }, asked({ accepted_terms: true }))).toEqual({
      error: "account_not_allowed",
    });
    expect(await gate?.({ user, source: { action: "create-user", method: "email-password" } }, asked({ accepted_terms: true, at_least_13: true }))).toBeUndefined();
    expect(await hook?.(user as never, asked({ at_least_13: true }))).toBe(false);
    expect(await hook?.(user as never, asked({ accepted_terms: true, at_least_13: true, locale: "de" }))).toMatchObject({
      data: { termsVersion: "concept-2026-12", locale: "de" },
    });
    expect(await hook?.(user as never, { path: "/callback/:id", body: undefined } as never)).toBe(false);
    // Outside a request the library gives the hook no context: null since
    // Better Auth 1.7.32, undefined before. Neither is an agreement.
    expect(await hook?.(user as never, null)).toBe(false);
    expect(await hook?.(user as never, undefined as never)).toBe(false);
  });

  // What a refusal of the hook does is up to the library: it must keep no
  // user. With a gate that lets everyone through, only the hook stands in
  // the way, so a version of the library that ignored it would fail here.
  it("keeps no user when the hook refuses, also behind a gate that lets everyone through", async () => {
    const options = authOptions({
      config: testConfig({ AUTH_DATABASE_URL: env.url("turfer_auth") }),
      pool: env.pool("turfer_auth"),
      logger: createLogger({ write: () => undefined }),
      hashing: passwordHashing({ peppers: testConfig().PASSWORD_PEPPERS }),
      registration: () => Promise.resolve("open"),
    });
    const open = betterAuth({ ...options, user: { ...options.user, validateUserInfo: () => Promise.resolve(undefined) } });
    const refused = fresh("refused-by-the-hook");
    const agreed = fresh("agreed-past-the-open-gate");

    await expect(open.api.signUpEmail({ body: { email: refused, password, name: "Turfer", at_least_13: true } as never })).rejects.toMatchObject({
      body: { code: "FAILED_TO_CREATE_USER" },
    });
    await open.api.signUpEmail({ body: { email: agreed, password, name: "Turfer", accepted_terms: true, at_least_13: true } as never });

    expect(await userOf(refused)).toHaveLength(0);
    expect(await userOf(agreed)).toHaveLength(1);
  });

  // The gate on its own, without the clearing that a registration does
  // first: an invitation that lapsed lets nobody in.
  it("lets nobody in on a lapsed invitation, also before it is cleared", async () => {
    const lapsed = fresh("lapsed-at-the-gate");
    await invite(lapsed, true);
    const gate = (await library("invite_only").$context).options.user?.validateUserInfo;
    const asked = { path: "/sign-up/email", body: { accepted_terms: true, at_least_13: true } } as never;

    expect(await gate?.({ user: { email: lapsed }, source: { action: "create-user", method: "email-password" } }, asked)).toEqual({ error: "account_not_allowed" });
    await env.owner.query(`update auth.invitation set expires_at = now() + interval '1 day' where address = $1`, [lapsed]);
    expect(await gate?.({ user: { email: lapsed }, source: { action: "create-user", method: "email-password" } }, asked)).toBeUndefined();
  });

  // With registration open, so that only the way in refuses.
  it("refuses an account by any other way in, such as a code by mail or a magic link", async () => {
    const auth = library("open");
    const validate = (await auth.$context).options.user?.validateUserInfo;
    for (const method of ["email-otp", "magic-link", "anonymous", "admin", "phone-number"]) {
      const asked = { path: "/sign-up/email", body: { accepted_terms: true, at_least_13: true } } as never;
      expect(await validate?.({ user: { email: fresh() }, source: { action: "create-user", method } as never }, asked), method).toEqual({
        error: "account_not_allowed",
      });
    }
  });
});

// The same answer and time for a known and an unknown address, an invited
// one and one that is not, also when the password is refused (accounts.md,
// "Hetzelfde antwoord voor elk adres").
describe("the same answer for every address", () => {
  it("answers a new address, a known one, a confirmed one and that of a Google account alike, no sooner than the floor", async () => {
    await setRegistration("open");
    const known = fresh("known");
    const confirmed = fresh("confirmed");
    await register(app, registration(known));
    await register(app, registration(confirmed));
    await env.owner.query(`update auth."user" set "emailVerified" = true where email = $1`, [confirmed]);
    const viaGoogle: Identity = { sub: inventedEnv.GOOGLE_ALLOWED_SUB, email: fresh("google"), name: "Invented" };
    await signIn(app, google, viaGoogle);

    const medians = await sameAnswer({
      new: (round) => register(app, registration(fresh(`new${String(round)}`))),
      known: () => register(app, registration(known)),
      confirmed: () => register(app, registration(confirmed)),
      google: () => register(app, registration(viaGoogle.email)),
    });

    expect(Math.min(...Object.values(medians))).toBeGreaterThanOrEqual(signUpFloorMs);
  });

  // Who may register is read for every address before the library looks at
  // it: a slow read of the setting then takes as long for a known address as
  // for a new one, also past the floor.
  it("answers a known and a new address alike while the setting is slow to read", async () => {
    const slowly = appWith({ readRegistration: () => sleep(900).then(() => "open" as const) });
    const known = fresh("known-slow");
    await register(slowly, registration(known));

    const medians = await sameAnswer(
      {
        new: (round) => register(slowly, registration(fresh(`slow${String(round)}`))),
        known: () => register(slowly, registration(known)),
      },
      { rounds: 3 },
    );

    expect(Math.min(...Object.values(medians))).toBeGreaterThanOrEqual(900);
  });

  it("answers an invited address and one that is not alike", async () => {
    await setRegistration("invite_only");
    // Invited before the clock runs: only the answers are timed.
    const invited = Array.from({ length: 5 }, (_, round) => fresh(`invited${String(round)}`));
    for (const email of invited) await invite(email);
    await sameAnswer({
      invited: (round) => register(app, registration(invited[round] ?? "")),
      "not invited": (round) => register(app, registration(fresh(`uninvited${String(round)}`))),
    });
  });

  // Two registrations of the same new address at once: both find no account,
  // both hash, and the second write meets the first one's address. That must
  // answer as a known address does, or the pair would say that the address
  // had no account yet (or, while invite_only, that it was invited).
  it.each(["open", "invite_only"] as const)("answers two registrations of one new address at once alike, as two of a known one (%s)", async (setting) => {
    await setRegistration(setting);
    const known = fresh("known-pair");
    if (setting === "invite_only") await invite(known);
    await register(app, registration(known));
    const from = lines.length;
    const pairOf = async (email: string) => {
      const [one, two] = await Promise.all([register(app, registration(email)), register(app, registration(email))]);
      return [one, two].map((response) => shapeOf(response));
    };

    const addresses = [known];
    for (let round = 0; round < 3; round++) {
      const email = fresh(`pair${String(round)}`);
      addresses.push(email);
      if (setting === "invite_only") await invite(email);
      const fresher = await pairOf(email);
      const older = await pairOf(known);

      expect(fresher, `round ${String(round)}`).toEqual(older);
      expect(fresher[0]).toEqual(fresher[1]);
      expect(await userOf(email)).toHaveLength(1);
    }
    // The second write fails in the library, which logs the error of
    // Postgres: its name and message, never the address it met.
    expectCleanLog(lines.slice(from), { addresses });
    // The race did happen: a write that met the address of the other.
    const outcomes = lines.slice(from).map((line) => (JSON.parse(line) as { outcome?: unknown }).outcome);
    expect(outcomes).toContain("not_created");
    expect(lines.slice(from).join("\n")).not.toMatch(/Key \(email\)/);
  });

  it("answers a password from a breach alike for a known and a new address", async () => {
    await setRegistration("open");
    const known = fresh("known-breach");
    await register(app, registration(known));

    await sameAnswer(
      {
        new: (round) => register(app, registration(fresh(`breach${String(round)}`), { password: leakedPhrase })),
        known: () => register(app, registration(known, { password: leakedPhrase })),
      },
      { rounds: 3 },
    );
    expect((await register(app, registration(known, { password: leakedPhrase }))).json()).toEqual({ code: "password_breached" });
  });

  // While registration is invite_only, a password from a breach gets the
  // same answer on an invited address as on one that is not: the check of
  // breaches comes before the gate, for every address. Otherwise the pair
  // would tell which addresses are invited (the third box of
  // turfer-ops#129). The own store of unconfirmed registrations of step 4.2
  // builds this order anew; this test keeps it.
  it("answers a password from a breach alike for an invited address and one that is not", async () => {
    await setRegistration("invite_only");
    const invited = Array.from({ length: 5 }, (_, round) => fresh(`invited-breach${String(round)}`));
    for (const email of invited) await invite(email);

    await sameAnswer({
      invited: (round) => register(app, registration(invited[round] ?? "", { password: leakedPhrase })),
      "not invited": (round) => register(app, registration(fresh(`uninvited-breach${String(round)}`), { password: leakedPhrase })),
    });
    expect((await register(app, registration(fresh("uninvited-breach"), { password: leakedPhrase }))).json()).toEqual({ code: "password_breached" });
    for (const email of invited) expect(await userOf(email)).toHaveLength(0);
  });
});

describe("a known address", () => {
  beforeAll(() => setRegistration("open"));

  it("leaves a confirmed account alone: its password, its rows", async () => {
    const email = fresh();
    await register(app, registration(email));
    await env.owner.query(`update auth."user" set "emailVerified" = true where email = $1`, [email]);
    const before = await userOf(email);

    await register(app, registration(email, { password: "another invented password" }));

    expect(await userOf(email)).toEqual(before);
  });

  // Regression test of step 2.4: registering with a password on the address
  // of a Google account gives that account no password.
  it("never gives an account of Google a password", async () => {
    const viaGoogle: Identity = { sub: inventedEnv.GOOGLE_ALLOWED_SUB, email: fresh("google-only"), name: "Invented" };
    const other = appWith();
    await env.owner.query(`delete from auth."user" where id in (select "userId" from auth.account where "providerId" = 'google')`);
    await signIn(other, google, viaGoogle);

    await register(other, registration(viaGoogle.email));

    expect((await userOf(viaGoogle.email)).map((row) => row["providerId"])).toEqual(["google"]);
  });
});

describe("a password from a known breach", () => {
  beforeAll(() => setRegistration("open"));

  it("is refused with password_breached, and nothing is kept", async () => {
    const email = fresh();

    const response = await register(app, registration(email, { password: leakedPhrase }));

    expect([response.statusCode, response.json()]).toEqual([400, { code: "password_breached" }]);
    expect(await userOf(email)).toHaveLength(0);
  });

  // k-anonymity: the service learns 5 of the 40 hex digits of the SHA-1,
  // with padding so the size of its answer says nothing either.
  it("is checked with only the first 5 characters of its SHA-1, with padding, as turferdvc", async () => {
    pwned.asked.length = 0;

    await register(app, registration(fresh(), { password: leakedPhrase }));

    expect(pwned.asked).toHaveLength(1);
    const { url, headers } = pwned.asked[0] ?? { url: new URL("http://none.invalid"), headers: new Headers() };
    expect(url.pathname).toBe(`/range/${sha1Of(leakedPhrase).slice(0, 5)}`);
    expect(url.search).toBe("");
    expect(headers.get("add-padding")).toBe("true");
    expect(headers.get("user-agent")).toBe("turferdvc");
    const sent = `${url.toString()} ${JSON.stringify([...headers])}`;
    expect(sent).not.toContain(leakedPhrase);
    expect(sent.toUpperCase()).not.toContain(sha1Of(leakedPhrase).slice(5));
  });

  it.each(["down", "silent"] as const)("sets nothing when the check is %s: 503 password_check_unavailable with Retry-After", async (mode) => {
    pwned.set(mode);
    const email = fresh();
    const started = performance.now();

    const response = await register(app, registration(email));

    expect([response.statusCode, response.json()]).toEqual([503, { code: "password_check_unavailable" }]);
    expectHeadersOfARefusal(response);
    expect(performance.now() - started).toBeLessThan(passwordCheckTimeoutMs + 2_000);
    expect(await userOf(email)).toHaveLength(0);
  });

  // An answer that is no range counted as "not leaked": the account was made
  // with whatever password was sent, or, for JSON, the registration failed
  // with 500 (M1 of the second external review of turfer#114).
  it.each(Object.keys(unusableRanges) as Unusable[])("sets nothing when the check gives an answer that is no range (%s): 503 password_check_unavailable", async (mode) => {
    pwned.set(mode);
    const email = fresh();
    const before = await rowCounts();

    const response = await register(app, registration(email, { password: leakedPhrase }));

    expect([response.statusCode, response.json()]).toEqual([503, { code: "password_check_unavailable" }]);
    expectHeadersOfARefusal(response);
    expect(await userOf(email)).toHaveLength(0);
    expect(await rowCounts()).toEqual(before);
  });

  it("is checked on every path of the library that sets a password", () => {
    expect([...passwordSettingPaths].sort()).toEqual(
      ["/admin/create-user", "/admin/set-user-password", "/change-password", "/email-otp/reset-password", "/phone-number/reset-password", "/reset-password", "/sign-up/email"].sort(),
    );
  });
});

// Every hash takes some 19 MiB outside the heap and a thread of the pool.
describe("the limit on hashes", () => {
  beforeAll(() => setRegistration("open"));

  it("answers one registration past the limit and its queue at once with 503 server_busy, without hashing, while the session still answers", async () => {
    const waiting: (() => void)[] = [];
    let hashed = 0;
    const held: HashWork = async () => {
      hashed++;
      await new Promise<void>((resolve) => waiting.push(resolve));
      return Buffer.alloc(32);
    };
    const limited = appWith({ hashWork: held });
    const placed = hashingBounds.atOnce + hashingBounds.waiting;
    const running = Array.from({ length: placed }, () => register(limited, registration(fresh())));
    await sleep(200);
    expect(hashed).toBe(hashingBounds.atOnce);

    const started = performance.now();
    const refused = await register(limited, registration(fresh()));
    const answeredIn = performance.now() - started;
    const sessionStarted = performance.now();
    const session = await limited.inject({ method: "GET", url: "/v1/session" });
    const sessionIn = performance.now() - sessionStarted;

    expect([refused.statusCode, refused.json()]).toEqual([503, { code: "server_busy" }]);
    expect(refused.headers["retry-after"]).toBe("5");
    expect(answeredIn).toBeLessThan(signUpFloorMs);
    expect(hashed).toBe(hashingBounds.atOnce);
    expect(session.statusCode).toBe(200);
    expect(sessionIn).toBeLessThan(500);

    await releaseUntil(running, waiting);
  });

  // Registrations have a budget of their own, in front of everything they
  // ask of the database of sign-in and of the library: two at once, eight
  // waiting. The next one is refused at once, and only those with a place
  // reach the library.
  it("lets 2 registrations work at once and 8 wait, and refuses the next one before the library", async () => {
    expect(registrationBounds).toEqual({ atOnce: 2, waiting: 8, waitMs: 2_000 });
    const waiting: (() => void)[] = [];
    const held: HashWork = async () => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return Buffer.alloc(32);
    };
    const recorder = authRecorder();
    const limited = appWith({ hashWork: held, watchAuth: recorder.watch });
    const placed = Array.from({ length: registrationBounds.atOnce + registrationBounds.waiting }, () => register(limited, registration(fresh())));
    await sleep(200);

    const refused = await register(limited, registration(fresh()));

    expect([refused.statusCode, refused.json()]).toEqual([503, { code: "server_busy" }]);
    expect(refused.headers["retry-after"]).toBe("5");
    expect(recorder.requests).toHaveLength(registrationBounds.atOnce);
    await releaseUntil(placed, waiting);
  });

  // Codex on turfer#114: who may register is read through the pool of the
  // app, which every signed-in request shares. Only within the budget, also
  // while registration is closed, so that a wave waits in front of that
  // pool instead of filling it, and the next one is refused before it reads.
  it("reads who may register only within its budget, also while closed", async () => {
    const waiting: (() => void)[] = [];
    let reads = 0;
    const readRegistration = async () => {
      reads++;
      await new Promise<void>((resolve) => waiting.push(resolve));
      return "closed" as const;
    };
    const limited = appWith({ readRegistration });
    const placed = Array.from({ length: registrationBounds.atOnce + registrationBounds.waiting }, () => register(limited, registration(fresh())));
    await sleep(200);
    expect(reads).toBe(registrationBounds.atOnce);

    const refused = await register(limited, registration(fresh()));

    expect([refused.statusCode, refused.json()]).toEqual([503, { code: "server_busy" }]);
    expect(refused.headers["retry-after"]).toBe("5");
    expect(reads).toBe(registrationBounds.atOnce);
    await releaseUntil(placed, waiting);
    expect((await Promise.all(placed)).map((answer) => [answer.statusCode, answer.body])).toEqual(
      placed.map(() => [200, JSON.stringify({ next: "confirm_address" })]),
    );
  });

  // Who may register is decided when a registration gets its place
  // (Beslissingen 2026-12-31): closing while one is on its way stops the
  // next ones, not that one. It makes an unconfirmed account, without a
  // session, as it would have a moment before.
  it("decides at admission: a registration that read open keeps its account when registration closes while it hashes", async () => {
    const waiting: (() => void)[] = [];
    let hashed = 0;
    const held: HashWork = async () => {
      hashed++;
      await new Promise<void>((resolve) => waiting.push(resolve));
      return Buffer.alloc(32);
    };
    let current: "open" | "closed" = "open";
    const limited = appWith({ hashWork: held, readRegistration: () => Promise.resolve(current) });
    const email = fresh("closed-meanwhile");
    const on = register(limited, registration(email));
    while (hashed < 1) await sleep(5);

    current = "closed";
    const placed = [on];
    await releaseUntil(placed, waiting);
    const response = await on;
    const after = register(limited, registration(fresh("after-closing")));
    const afterResponse = await after;

    expect([response.statusCode, response.json()]).toEqual([200, { next: "confirm_address" }]);
    expect(response.cookies).toEqual([]);
    expect((await userOf(email)).map((row) => [row["emailVerified"], row["providerId"]])).toEqual([[false, "credential"]]);
    expect([afterResponse.statusCode, afterResponse.json()]).toEqual([200, { next: "confirm_address" }]);
    expect(hashed).toBe(1);
  });

  // No hash holds a connection to the database while it works. Only two
  // hash at once (the budget of registration) and the pool of sign-in has
  // five, so the session alone would answer even if each held one
  // (CodeRabbit on turfer#114): Postgres is asked too, while both hashes
  // work, whether a connection of sign-in is busy or in a transaction.
  // Better Auth runs sign-up in a transaction whenever its adapter has them.
  it("holds no connection while it hashes", async () => {
    let hashing = 0;
    const slow: HashWork = async () => {
      hashing++;
      await sleep(2_000);
      return Buffer.alloc(32);
    };
    const limited = appWith({ hashWork: slow });
    // Signed in, so that the session asks the pool of sign-in for its row.
    const { browser } = await signIn(limited, google, { sub: inventedEnv.GOOGLE_ALLOWED_SUB, email: fresh("pool"), name: "Invented" });
    expect(browser.jar.has(sessionCookie)).toBe(true);
    const running = Array.from({ length: registrationBounds.atOnce }, () => register(limited, registration(fresh())));
    while (hashing < registrationBounds.atOnce) await sleep(5);

    const { rows } = await env.owner.query(
      `select state from pg_stat_activity where datname = current_database() and usename = 'turfer_auth' and state is distinct from 'idle'`,
    );
    const started = performance.now();
    const session = await limited.inject({ method: "GET", url: "/v1/session", headers: browser.headers() });

    expect(rows).toEqual([]);
    expect(session.json()).toEqual({ signed_in: true });
    expect(performance.now() - started).toBeLessThan(1_000);
    await Promise.all(running);
  });
});

// An account with a password signs in only from step 4.2, with the second
// step. Here the library on its own signs it in, to try the rule of
// sessions.ts: such an account keeps its session once its address is
// confirmed, and never before.
describe("the session of an account with a password", () => {
  beforeAll(() => setRegistration("open"));

  async function signedInWithPassword(email: string, typed = password): Promise<Browser> {
    const response = await library().api.signInEmail({ body: { email, password: typed }, asResponse: true, headers: new Headers({ origin }) });
    const browser = new Browser();
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ""] = cookie.split(";");
      const at = pair.indexOf("=");
      browser.jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return browser;
  }
  const signedInNow = async (browser: Browser) => {
    const response = await app.inject({ method: "GET", url: "/v1/session", headers: browser.headers() });
    browser.take(response);
    return response.json<{ signed_in: boolean }>().signed_in;
  };

  it("lasts once the address is confirmed, and ends at the next request once it is not", async () => {
    const email = fresh();
    await register(app, registration(email));
    await env.owner.query(`update auth."user" set "emailVerified" = true where email = $1`, [email]);
    const browser = await signedInWithPassword(email);

    expect(browser.jar.has(sessionCookie)).toBe(true);
    expect(await signedInNow(browser)).toBe(true);

    await env.owner.query(`update auth."user" set "emailVerified" = false where email = $1`, [email]);
    expect(await signedInNow(browser)).toBe(false);
    expect(browser.jar.has(sessionCookie)).toBe(false);
  });

  it("gets none while the address is not confirmed", async () => {
    const email = fresh();
    await register(app, registration(email));

    const browser = await signedInWithPassword(email).catch(() => new Browser());

    expect(browser.jar.has(sessionCookie)).toBe(false);
  });

  // é as one character or as e and an accent: the same password.
  it("opens with café in either spelling", async () => {
    const email = fresh();
    await register(app, registration(email, { password: "café au lait 2026" }));
    await env.owner.query(`update auth."user" set "emailVerified" = true where email = $1`, [email]);

    expect((await signedInWithPassword(email, "cafe\u0301 au lait 2026")).jar.has(sessionCookie)).toBe(true);
  });

  it("ends at the start of the server once the address is not confirmed, and only then", async () => {
    const [kept, lost] = [fresh("kept"), fresh("lost")];
    for (const email of [kept, lost]) {
      await register(app, registration(email));
      await env.owner.query(`update auth."user" set "emailVerified" = true where email = $1`, [email]);
      await signedInWithPassword(email);
    }
    await env.owner.query(`update auth."user" set "emailVerified" = false where email = $1`, [lost]);
    const sessionsOf = async (email: string) =>
      (await env.owner.query<{ n: number }>(`select count(*)::int as n from auth.session s join auth."user" u on u.id = s."userId" where u.email = $1`, [email]))
        .rows[0]?.n;

    await endSessionsNotAdmitted(env.pool("turfer_auth"), new Set([inventedEnv.GOOGLE_ALLOWED_SUB]), { info: () => undefined });

    expect(await sessionsOf(kept)).toBe(1);
    expect(await sessionsOf(lost)).toBe(0);
  });
});

describe("a registration that lapsed", () => {
  beforeAll(() => setRegistration("open"));

  it("goes after a day without confirming, with its rows, at the next registration; a younger, a confirmed and a Google account stay", async () => {
    const [old, young, confirmed] = [fresh("old"), fresh("young"), fresh("old-confirmed")];
    for (const email of [old, young, confirmed]) await register(app, registration(email));
    await env.owner.query(`update auth."user" set "createdAt" = now() - interval '25 hours' where email = any($1)`, [[old, confirmed]]);
    await env.owner.query(`update auth."user" set "emailVerified" = true where email = $1`, [confirmed]);
    const googleOnly = randomUUID();
    await env.owner.query(
      `insert into auth."user" (id, name, email, "emailVerified", "profileId", "createdAt") values ($1, 'Invented', $2, false, $3, now() - interval '3 days')`,
      [googleOnly, fresh("google-unconfirmed"), randomUUID()],
    );
    await env.owner.query(
      `insert into auth.account (id, "accountId", "providerId", "userId", "updatedAt") values ($1, $2, 'google', $3, now())`,
      [randomUUID(), "100000000000000000555", googleOnly],
    );

    await register(app, registration(fresh()));

    expect(await userOf(old)).toHaveLength(0);
    expect(await userOf(young)).toHaveLength(1);
    expect(await userOf(confirmed)).toHaveLength(1);
    expect((await env.owner.query(`select 1 from auth."user" where id = $1`, [googleOnly])).rows).toHaveLength(1);
  });

  // A user row whose account row never came (a write that stopped halfway)
  // lapses too; one of Google, with its address confirmed, stays.
  it("goes also without an account row", async () => {
    const [bare, confirmed] = [randomUUID(), randomUUID()];
    for (const [id, verified] of [[bare, false], [confirmed, true]] as const) {
      await env.owner.query(
        `insert into auth."user" (id, name, email, "emailVerified", "profileId", "createdAt") values ($1, 'Invented', $2, $3, $4, now() - interval '2 days')`,
        [id, fresh("bare"), verified, randomUUID()],
      );
    }

    await register(app, registration(fresh()));

    expect((await env.owner.query(`select 1 from auth."user" where id = $1`, [bare])).rows).toHaveLength(0);
    expect((await env.owner.query(`select 1 from auth."user" where id = $1`, [confirmed])).rows).toHaveLength(1);
  });

  // However many lapsed before it: the address that registers again is
  // cleared itself, so the new registration takes its place.
  it("clears the address that registers again, also behind many older ones", async () => {
    const email = fresh("behind");
    await register(app, registration(email));
    await env.owner.query(`update auth."user" set "createdAt" = now() - interval '25 hours' where email = $1`, [email]);
    // More older lapsed registrations than one registration clears, made
    // after the first one, which clears some itself.
    for (let n = 0; n < 25; n++) {
      const id = randomUUID();
      await env.owner.query(
        `insert into auth."user" (id, name, email, "emailVerified", "profileId", "createdAt") values ($1, 'Invented', $2, false, $3, now() - interval '3 days')`,
        [id, fresh("older"), randomUUID()],
      );
      await env.owner.query(`insert into auth.account (id, "accountId", "providerId", "userId", password, "updatedAt") values ($1, $2, 'credential', $2, 'x', now())`, [randomUUID(), id]);
    }
    const [before] = await userOf(email);
    expect(before?.["providerId"]).toBe("credential");

    await register(app, registration(email, { password: "the second invented password" }));
    const rows = await userOf(email);

    // One account with a password, the new one: a registration that cleared
    // the old one and made nothing would pass the comparisons on their own,
    // as nothing differs from the old id (CodeRabbit on turfer#114).
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["providerId"]).toBe("credential");
    expect(rows[0]?.["id"]).not.toBe(before?.["id"]);
    expect(rows[0]?.["password"]).not.toBe(before?.["password"]);
  });

  it("leaves its address free for a new registration", async () => {
    const email = fresh("again");
    await register(app, registration(email));
    await env.owner.query(`update auth."user" set "createdAt" = now() - interval '25 hours' where email = $1`, [email]);

    await register(app, registration(email, { password: "the second invented password" }));

    const rows = await userOf(email);
    expect(rows).toHaveLength(1);
    expect(Date.now() - (rows[0]?.["createdAt"] as Date).getTime()).toBeLessThan(60_000);
  });

  // The owner may renew an invitation while a registration clears the lapsed
  // ones: the renewal stays. The clearing deletes a row only if it is still
  // lapsed when it deletes it, not only when it chose it.
  it("leaves an invitation that is renewed while it is cleared", async () => {
    const renewed = fresh("renewed");
    await invite(renewed, true);
    const warn = vi.fn();
    const owner = await env.owner.connect();
    try {
      await owner.query("begin");
      await owner.query(`update auth.invitation set invited_at = now(), expires_at = now() + interval '30 days' where address = $1`, [renewed]);
      const clearing = clearLapsed(env.pool("turfer_auth"), { warn }, fresh("other"));
      await waitingForALock();
      await owner.query("commit");
      await clearing;
    } finally {
      owner.release();
    }

    // Clearing swallows its errors: a statement that broke would leave the
    // row as well.
    expect(warn).not.toHaveBeenCalled();
    expect((await env.owner.query(`select 1 from auth.invitation where address = $1`, [renewed])).rows).toHaveLength(1);
  });

  // The same for a registration: one that is confirmed while the batch
  // deletes it stays (CodeRabbit on turfer#114). Nothing confirms an
  // address before step 4.2; then it can happen.
  it("leaves a registration that is confirmed while it is cleared", async () => {
    const id = randomUUID();
    // The oldest of all, so that the batch surely takes it.
    await env.owner.query(
      `insert into auth."user" (id, name, email, "emailVerified", "profileId", "createdAt") values ($1, 'Invented', $2, false, $3, now() - interval '10 years')`,
      [id, fresh("confirmed-meanwhile"), randomUUID()],
    );
    await env.owner.query(`insert into auth.account (id, "accountId", "providerId", "userId", password, "updatedAt") values ($1, $2, 'credential', $2, 'x', now())`, [randomUUID(), id]);
    const warn = vi.fn();
    const owner = await env.owner.connect();
    try {
      await owner.query("begin");
      await owner.query(`update auth."user" set "emailVerified" = true where id = $1`, [id]);
      const clearing = clearLapsed(env.pool("turfer_auth"), { warn }, fresh("other"));
      await waitingForALock();
      await owner.query("commit");
      await clearing;
    } finally {
      owner.release();
    }

    expect(warn).not.toHaveBeenCalled();
    expect((await env.owner.query(`select 1 from auth."user" where id = $1`, [id])).rows).toHaveLength(1);
  });

  it("takes an invitation that lapsed along", async () => {
    const lapsed = fresh("lapsed-invitation");
    await invite(lapsed, true);

    await register(app, registration(fresh()));

    expect((await env.owner.query(`select 1 from auth.invitation where address = $1`, [lapsed])).rows).toHaveLength(0);
  });
});

describe("the log of a registration", () => {
  beforeAll(() => setRegistration("open"));

  it("says in one line what became of it, with the id of a new account and the network, never the address or the password", async () => {
    const email = fresh();
    const from = lines.length;

    await register(app, registration(email));
    await register(app, registration(email));
    await setRegistration("closed");
    await register(app, registration(fresh()));
    await setRegistration("open");
    await register(app, registration(fresh(), { password: leakedPhrase }));

    const written = lines.slice(from);
    const events = written.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line["event"] === "registration");
    const [row] = await userOf(email);
    expect(events.map((line) => line["outcome"])).toEqual(["created", "known_address", "refused_closed", "password_breached"]);
    expect(events[0]).toMatchObject({ account: row?.["id"], network: "127.0.0.0/24" });
    expect(events.slice(1).every((line) => !("account" in line))).toBe(true);
    // Nothing else of the request goes into the line.
    for (const line of events) {
      expect(Object.keys(line).filter((key) => !["level", "time", "module", "event", "outcome", "account", "network", "msg"].includes(key))).toEqual([]);
    }
    expectCleanLog(written, { addresses: [email], tokens: [password, leakedPhrase] });
  });

  it("writes one line at most for a full limit, however many it refuses", async () => {
    const waiting: (() => void)[] = [];
    const held: HashWork = async () => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return Buffer.alloc(32);
    };
    const limited = appWith({ hashWork: held });
    const placed = Array.from({ length: hashingBounds.atOnce + hashingBounds.waiting }, () => register(limited, registration(fresh())));
    await sleep(200);
    const from = lines.length;

    const refused = await Promise.all(Array.from({ length: 20 }, () => register(limited, registration(fresh()))));

    expect(refused.every((response) => response.statusCode === 503)).toBe(true);
    expect(lines.slice(from).filter((line) => line.includes("too busy"))).toHaveLength(1);
    expect(lines.slice(from).filter((line) => line.includes('"event":"registration"'))).toHaveLength(1);
    await releaseUntil(placed, waiting);
  });
});

// Only the admin adds an invitation (as the owner of the database, until the
// admin screens of step 5.3). The role of sign-in reads them and clears
// those that lapsed; the app and the backup never write one.
describe("the invitations", () => {
  it("are read and cleared by the role of sign-in, which adds none", async () => {
    const address = fresh("rights");
    await invite(address);
    const asAuth = env.pool("turfer_auth");

    expect((await asAuth.query(`select address from auth.invitation where address = $1`, [address])).rows).toHaveLength(1);
    await expect(asAuth.query(`insert into auth.invitation (address) values ($1)`, [fresh("by-auth")])).rejects.toMatchObject({ code: "42501" });
    await expect(asAuth.query(`update auth.invitation set expires_at = now() + interval '1 year' where address = $1`, [address])).rejects.toMatchObject({
      code: "42501",
    });
    await expect(env.pool("turfer_app").query(`select 1 from auth.invitation`)).rejects.toMatchObject({ code: "42501" });
    expect((await asAuth.query(`delete from auth.invitation where address = $1`, [address])).rowCount).toBe(1);
  });

  it("keep an address only in small letters, and never one without an @", async () => {
    for (const address of ["Capital@example.test", "no-at-sign.example.test", "two@@example.test", "line\n@example.test"]) {
      await expect(env.owner.query(`insert into auth.invitation (address) values ($1)`, [address]), address).rejects.toMatchObject({ code: "23514" });
    }
  });
});

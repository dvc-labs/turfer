// Sign-in, with Better Auth. Its settings follow the conditions under which
// Turfer uses the library: a setting below that guards an account never goes
// back without a new decision, and the regression tests in
// tests/database/sign-in.test.ts prove each one.
//
// Step 3.1 has Google only, and registration is closed: only the Google
// account in GOOGLE_ALLOWED_SUB gets in, and since step 3.5c the one in
// GOOGLE_ALLOWED_SUB_TWO when that is set. Since step 4.1 an account can also
// be registered with e-mail and password, behind the gate of gate.ts; it
// cannot sign in with its password until the second step of step 4.2. The
// e-mail codes, the second step and bearer tokens come with their own steps
// in phase 4.
import { createHmac, randomUUID } from "node:crypto";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { createAuthMiddleware, getOAuthState } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { haveIBeenPwned } from "better-auth/plugins/haveibeenpwned";
import { PostgresDialect } from "kysely";
import type { Pool } from "pg";
import type { Logger } from "pino";
import { Locale, agreesToTerms, appBase, passwordLength, signInRefused, termsChanged, termsNotAccepted, termsVersion } from "@turfer/core";
import type { Config } from "../config.ts";
import { type Registration, codeOf, mayRegister, registrationNote } from "./gate.ts";
import { type PasswordHashing, passwordHashing } from "./passwords.ts";

export const authBasePath = "/v1/auth";

// Where the app lives. Sign-in sends the browser back to the screen under it
// that the browser opened (routes.ts), and to this address when it knows no
// screen, as after a failure on the way.
export const appPath = appBase;

// Every cookie of sign-in starts with this; the session is in the first.
export const cookiePrefix = "__Host-turfer";
export const sessionCookie = `${cookiePrefix}.session_token`;

type AuthConfig = Pick<
  Config,
  | "APP_URL"
  | "GOOGLE_CLIENT_ID"
  | "GOOGLE_CLIENT_SECRET"
  | "GOOGLE_ALLOWED_SUB"
  | "GOOGLE_ALLOWED_SUB_TWO"
  | "AUTH_SERVER_SECRET"
  | "AUTH_HMAC_KEY"
  | "PASSWORD_PEPPERS"
>;

export interface AuthSetup {
  config: AuthConfig;
  // Connects as turfer_auth, the only role that reads the auth tables.
  pool: Pool;
  logger: Logger;
  // The Google accounts that may get in: those of the configuration
  // (admittedSubs). Only tests with many made-up accounts pass their own.
  admitted?: ReadonlySet<string>;
  // How passwords are hashed (passwords.ts); a test passes work of its own.
  hashing?: PasswordHashing;
  // The setting registration, as the app reads it. Without it nobody
  // registers: a setup that does not say so is closed.
  registration?: () => Promise<Registration>;
}

// Every path of the library that sets a password, given to the check of
// breaches by name, so that an update of the library that changes its own
// list takes none out. The same list as the tests.
export const passwordSettingPaths = [
  "/sign-up/email",
  "/change-password",
  "/reset-password",
  "/email-otp/reset-password",
  "/phone-number/reset-password",
  "/admin/create-user",
  "/admin/set-user-password",
] as const;

// The name every account with a password gets: a page chooses none.
export const registeredName = "Turfer";

// Only the subs that are set: an absent second account is no sub at all,
// so a profile without a sub can never match it.
export const admittedSubs = (config: Pick<AuthConfig, "GOOGLE_ALLOWED_SUB" | "GOOGLE_ALLOWED_SUB_TWO">): ReadonlySet<string> =>
  new Set([config.GOOGLE_ALLOWED_SUB, config.GOOGLE_ALLOWED_SUB_TWO].filter((sub) => sub !== undefined));

const day = 24 * 60 * 60;

// How long a session lasts, in seconds (finding M1 of the D2 review of step
// 3.8b). Unused for a week it ends; in use it moves on, at most once a day.
// Whatever the use, it ends a fixed time after signing in: 30 days when the
// switch Stay signed in was on, one day when it was off. The library knows
// only the first two; sessions.ts holds the last.
export const sessionLimits = { unused: 7 * day, movesOnAfter: day, staying: 30 * day, notStaying: day } as const;

// A keyed hash: whoever reads the database cannot try every short code
// without the key, which lives in the configuration only. node:crypto does
// the work.
export function keyedHash(key: string, purpose: string, value: string): string {
  return createHmac("sha256", key).update(`${purpose}\u0000${value}`).digest("base64url");
}

// Turfer uses no token of Google after sign-in, so it keeps none.
const noTokens = {
  accessToken: null,
  refreshToken: null,
  idToken: null,
  accessTokenExpiresAt: null,
  refreshTokenExpiresAt: null,
};

const levels = { debug: "debug", info: "info", success: "info", warn: "warn", error: "error" } as const;

// An error keeps its name and message in the log; the logger masks secrets.
const detail = (value: unknown) =>
  value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value;

// Whether the sign-in on its way asked to stay signed in. Turfer put the
// answer in the state of the sign-in itself (routes.ts), which the library
// keeps encrypted in a cookie while the browser is at Google: nobody can
// change it on the way.
async function staysSignedIn(): Promise<boolean> {
  const state: unknown = await getOAuthState();
  return typeof state === "object" && state !== null && "staySignedIn" in state && state.staySignedIn === true;
}

// Whether a sign-in with Google on its way started with the two yeses of a
// registration, kept in the same encrypted state (routes.ts), and for which
// version of the terms. Without such a state, as outside a sign-in, there
// was no agreement. Yeses for another version than the server holds now, or
// for none (a start from before versions rode along), agree to nothing: the
// terms changed while the browser was at Google (terms_changed).
async function agreementAtStart(): Promise<"agreed" | "changed" | "none"> {
  let state: unknown;
  try {
    state = await getOAuthState();
  } catch {
    return "none";
  }
  if (typeof state !== "object" || state === null || !("agreedToTerms" in state) || state.agreedToTerms !== true) return "none";
  return "termsVersion" in state && state.termsVersion === termsVersion ? "agreed" : "changed";
}

// The language of the mails that the start of a registration with Google
// chose, kept in the same encrypted state (routes.ts); none outside a
// sign-in, or for a language Turfer does not write.
async function localeAtStart(): Promise<Locale | undefined> {
  let state: unknown;
  try {
    state = await getOAuthState();
  } catch {
    return undefined;
  }
  return Locale.safeParse(typeof state === "object" && state !== null && "locale" in state ? state.locale : undefined).data;
}

// The body of the request to the library, for a hook that gets its context.
const bodyOf = (context: unknown): unknown =>
  typeof context === "object" && context !== null && "body" in context ? context.body : undefined;
const pathOf = (context: unknown): unknown =>
  typeof context === "object" && context !== null && "path" in context ? context.path : undefined;

export function authOptions({ config, pool, logger, admitted, hashing, registration = () => Promise.resolve("closed") }: AuthSetup) {
  const origin = new URL(config.APP_URL).origin;
  const log = logger.child({ module: "auth" });
  const allowedSubs = admitted ?? admittedSubs(config);
  const passwords = hashing ?? passwordHashing({ peppers: config.PASSWORD_PEPPERS });
  const gate = { registration, pool, log };

  return {
    appName: "Turfer",
    baseURL: origin,
    basePath: authBasePath,
    // Given here, both ways, so that a BETTER_AUTH_SECRET(S) in the
    // environment can never take their place. config.ts refuses those anyway.
    secret: config.AUTH_SERVER_SECRET,
    secrets: [{ version: 1, value: config.AUTH_SERVER_SECRET }],
    trustedOrigins: [origin],
    database: { dialect: new PostgresDialect({ pool }), type: "postgres", schemaName: "auth" },
    telemetry: { enabled: false },
    // Through Turfer's logger, which masks, and never to the console.
    logger: {
      level: "warn",
      log: (level, message, ...args) => {
        log[levels[level]](args.length > 0 ? { details: args.map(detail) } : {}, message);
      },
    },
    // Turfer's own limits live in Postgres (step 4.3). The library's limiter
    // would need the visitor's address, which Turfer does not give it.
    rateLimit: { enabled: false },
    session: {
      expiresIn: sessionLimits.unused,
      updateAge: sessionLimits.movesOnAfter,
      // Written when the session is made, from the switch on the sign-in
      // screen (migration 0016). Never from a request to the library.
      additionalFields: { staySignedIn: { type: "boolean", required: true, input: false, defaultValue: false } },
    },
    user: {
      additionalFields: {
        // The random bridge to the app schema: rides never carry the user id.
        profileId: { type: "string", required: true, input: false, unique: true, defaultValue: () => randomUUID() },
        // The account language, Dutch unless chosen otherwise. A
        // registration names it; the hook below writes it, never the input.
        locale: { type: "string", required: true, input: false, defaultValue: "nl" },
        // The terms the account agreed to, and when, with the declaration of
        // being 13 or older (migration 0017). Written by the server alone, and
        // never in an answer.
        termsVersion: { type: "string", required: false, input: false, returned: false },
        termsAcceptedAt: { type: "date", required: false, input: false, returned: false },
      },
      // The gate for every account. The library asks this before it creates,
      // links or signs in anyone, so a refused account leaves nothing
      // behind. Google: only the configured accounts, and a new account only
      // with the two yeses of a registration sent at the start, for the
      // version of the terms the server still holds (terms_changed).
      // E-mail and password: the gate of gate.ts. Anything else, such as a
      // code by mail or a magic link, is refused.
      validateUserInfo: async ({ source, user }, context) => {
        if (source.method === "oauth") {
          const sub = source.oauth?.profile?.["sub"];
          const allowed = source.oauth?.providerId === "google" && typeof sub === "string" && allowedSubs.has(sub);
          if (!allowed) return { error: signInRefused };
          if (source.action === "create-user") {
            const agreement = await agreementAtStart();
            if (agreement === "none") return { error: termsNotAccepted };
            if (agreement === "changed") return { error: termsChanged };
          }
          return undefined;
        }
        if (source.method === "email-password" && source.action === "create-user" && typeof user.email === "string") {
          return (await mayRegister(gate, user.email, bodyOf(context))) ? undefined : { error: signInRefused };
        }
        return { error: signInRefused };
      },
    },
    // Registration with e-mail and password. The library answers a known
    // address as it answers a new one, and gives no session: the address is
    // confirmed first, with the code of step 4.2, and signing in with the
    // password opens only with that second step. The lengths below are in
    // the library's own count (UTF-16): a character counts once in Turfer's
    // schema (registration.ts), and twice at most here, so the library is
    // never the stricter one.
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      autoSignIn: false,
      minPasswordLength: passwordLength.min,
      maxPasswordLength: passwordLength.max * 2,
      password: { hash: (password: string) => passwords.hash(password), verify: (data: { hash: string; password: string }) => passwords.verify(data) },
    },
    account: {
      // Never link a provider to an account because the e-mail address is the
      // same: that took over accounts in the spike of step 2.4.
      accountLinking: { disableImplicitLinking: true },
      encryptOAuthTokens: true,
      updateAccountOnSignIn: false,
      // The state of a sign-in on its way rides in an encrypted cookie, not in
      // the database, so a sign-in that is refused or left halfway leaves no row.
      storeStateStrategy: "cookie",
    },
    // Codes and identifiers are stored with HMAC, with a key of their own.
    verification: {
      storeIdentifier: { hash: (identifier: string) => Promise.resolve(keyedHash(config.AUTH_HMAC_KEY, "identifier", identifier)) },
    },
    databaseHooks: {
      // Every new account agreed to the terms: the gate let it in only so.
      // Asked again here, so that a path past the gate still makes nothing.
      // A registration also names the language of its account.
      user: {
        create: {
          before: async (user, context) => {
            const viaGoogle = pathOf(context) === "/callback/:id";
            const agreed = viaGoogle ? (await agreementAtStart()) === "agreed" : agreesToTerms(bodyOf(context));
            if (!agreed) return false;
            const body = bodyOf(context);
            // The language chosen on the screen to register, with a password
            // or with Google (the first external review of turfer#117).
            const locale = viaGoogle
              ? await localeAtStart()
              : Locale.safeParse(typeof body === "object" && body !== null && "locale" in body ? body.locale : undefined).data;
            return {
              data: { ...user, termsVersion, termsAcceptedAt: new Date(), ...(locale === undefined ? {} : { locale }) },
            };
          },
          after: (user) => {
            const note = registrationNote.getStore();
            if (note) note.created = user.id;
            return Promise.resolve();
          },
        },
      },
      // A session that does not stay signed in expires after a day in the
      // database too, and the library does not move it on (below).
      session: {
        create: {
          // The sessions of the same account that ended, by their expiry or
          // their limit (sessions.ts), go when a new one is made: the
          // library removes an expired session only when it reads it, and a
          // browser that forgot its cookie never asks again. One statement,
          // and only rows of this account.
          // Housekeeping: when it fails, as when Postgres ends the
          // connection, the sign-in still succeeds, and the next one of
          // this account clears them. The log has only the code.
          after: async (session) => {
            try {
              await pool.query(
                `delete from auth.session where "userId" = $1 and id <> $2 and ("expiresAt" < now()
                  or "createdAt" < now() - make_interval(secs => case when "staySignedIn" then $3::int else $4::int end))`,
                [session.userId, session.id, sessionLimits.staying, sessionLimits.notStaying],
              );
            } catch (error) {
              log.warn({ code: codeOf(error) }, "Could not clear the ended sessions of an account");
            }
          },
          before: async (session) => {
            const stay = await staysSignedIn();
            return {
              data: {
                ...session,
                staySignedIn: stay,
                ...(stay ? {} : { expiresAt: new Date(Date.now() + sessionLimits.notStaying * 1000) }),
              },
            };
          },
        },
      },
      account: {
        create: { before: (account) => Promise.resolve({ data: { ...account, ...noTokens } }) },
        update: {
          before: (account) =>
            Promise.resolve({
              data: Object.fromEntries(Object.entries(account).map(([key, value]) => [key, key in noTokens ? null : value])),
            }),
        },
      },
    },
    advanced: {
      // Every cookie as __Host-turfer.*: Secure, HttpOnly, SameSite=Lax, Path=/
      // and no Domain, so it belongs to this one host. Secure is set by hand,
      // so that the library does not put __Secure- in front of the name.
      useSecureCookies: false,
      cookiePrefix,
      defaultCookieAttributes: { secure: true, httpOnly: true, sameSite: "lax", path: "/" },
      // No address of the visitor with a session.
      ipAddress: { disableIpTracking: true },
      // The library's own checks of the Origin of a write and of CSRF, set
      // here so that they hold in every run. Left to the library, both are
      // off whenever NODE_ENV is test or TEST holds anything but "false", as
      // in every run of vitest (finding L17 of the D2 review of step 3.8b).
      // Turfer's own check of the Origin (http/origin.ts) comes first; these
      // stand behind it.
      disableOriginCheck: false,
      disableCSRFCheck: false,
    },
    // Back from Google, the cookie follows the switch. Off: a cookie without
    // an expiry, which a browser forgets when it closes, and the library's
    // own mark that the session does not move on. On: a cookie for the week,
    // and any such mark of an earlier session goes. The limit itself is on
    // the server (sessions.ts): a browser that restores its tabs brings a
    // cookie without an expiry back too.
    hooks: {
      after: createAuthMiddleware(async (context) => {
        const made = context.context.newSession;
        if (context.path !== "/callback/:id" || !made) return;
        const stay = (made.session as { staySignedIn?: unknown }).staySignedIn === true;
        await setSessionCookie(context, made, !stay);
      }),
    },
    // Every failure on the way back from Google lands on the page of the app,
    // with a code in the address. The library's own error page is not served.
    // An error the library did not expect, such as one of Postgres, its router
    // would write whole to the console itself, past the logger that masks,
    // with any values of a row in its detail (turfer-ops#130). Thrown instead,
    // createAuth answers it as the router did. Its refusals and redirects stay
    // its own answers: only other errors are thrown.
    onAPIError: { errorURL: `${origin}${appPath}`, throw: true },
    // A new password that appears in a known breach is refused, on every path
    // that sets one. Only the first 5 characters of its SHA-1 leave, with
    // padding, through the outgoing fetch of the server (User-Agent turferdvc,
    // a time-out and a limit). When the service does not answer, nothing is
    // set: the library fails closed, and registration says so with a code of
    // its own (sign-up.ts).
    plugins: [haveIBeenPwned({ paths: [...passwordSettingPaths] })],
    socialProviders: {
      google: {
        clientId: config.GOOGLE_CLIENT_ID,
        clientSecret: config.GOOGLE_CLIENT_SECRET,
        // Only the redirect to Google, never an ID token sent by a browser.
        disableIdTokenSignIn: true,
        // Lets you pick the account, also when the browser knows several.
        prompt: "select_account",
        // Turfer keeps no profile picture.
        mapProfileToUser: () => ({ image: undefined }),
      },
    },
  } satisfies BetterAuthOptions;
}

// An error the library did not expect gets the answer its router gave, a
// bare 500, so that sign-in and registration answer as before (routes.ts,
// sign-up.ts). The log has only its code: the message or detail of an error
// of Postgres may hold the values of a row.
export function answerUnexpected(handler: (request: Request) => Promise<Response>, log: Pick<Logger, "error">) {
  return async (request: Request): Promise<Response> => {
    try {
      return await handler(request);
    } catch (error) {
      log.error({ module: "auth", code: codeOf(error) }, "Sign-in met an error it did not expect");
      return new Response(null, { status: 500 });
    }
  };
}

// The library, with its handler guarded: whoever holds it always gets an
// answer, as before (fetch is the same handler under another name).
export function createAuth(setup: AuthSetup) {
  const auth = betterAuth(authOptions(setup));
  const handler = answerUnexpected(auth.handler, setup.logger);
  return { ...auth, handler, fetch: handler };
}

export type Auth = ReturnType<typeof createAuth>;

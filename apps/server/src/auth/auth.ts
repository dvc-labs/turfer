// Sign-in, with Better Auth. Its settings follow the conditions under which
// Turfer uses the library: a setting below that guards an account never goes
// back without a new decision, and the regression tests in
// tests/database/sign-in.test.ts prove each one.
//
// Step 3.1 has Google only, and registration is closed: only the Google
// account in GOOGLE_ALLOWED_SUB gets in, and since step 3.5c the one in
// GOOGLE_ALLOWED_SUB_TWO when that is set. Passwords, e-mail codes, the second
// step and bearer tokens come with their own steps in phase 4.
import { createHmac, randomUUID } from "node:crypto";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { createAuthMiddleware, getOAuthState } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { PostgresDialect } from "kysely";
import type { Pool } from "pg";
import type { Logger } from "pino";
import { appBase, signInRefused } from "@turfer/core";
import type { Config } from "../config.ts";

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
  "APP_URL" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET" | "GOOGLE_ALLOWED_SUB" | "GOOGLE_ALLOWED_SUB_TWO" | "AUTH_SERVER_SECRET" | "AUTH_HMAC_KEY"
>;

export interface AuthSetup {
  config: AuthConfig;
  // Connects as turfer_auth, the only role that reads the auth tables.
  pool: Pool;
  logger: Logger;
  // The Google accounts that may get in: those of the configuration
  // (admittedSubs). Only tests with many made-up accounts pass their own.
  admitted?: ReadonlySet<string>;
}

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

export function authOptions({ config, pool, logger, admitted }: AuthSetup) {
  const origin = new URL(config.APP_URL).origin;
  const log = logger.child({ module: "auth" });
  const allowedSubs = admitted ?? admittedSubs(config);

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
        // The account language, Dutch unless chosen otherwise (step 4.1).
        locale: { type: "string", required: true, input: false, defaultValue: "nl" },
      },
      // Registration is closed: only the configured Google accounts get an
      // account or a session. The library asks this before it creates, links
      // or signs in anyone, so a refused account leaves nothing behind.
      validateUserInfo: ({ source }) => {
        const sub = source.oauth?.profile?.["sub"];
        const allowed =
          source.method === "oauth" &&
          source.oauth?.providerId === "google" &&
          typeof sub === "string" &&
          allowedSubs.has(sub);
        return allowed ? undefined : { error: signInRefused };
      },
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
              const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "unknown";
              log.warn({ code }, "Could not clear the ended sessions of an account");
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
    onAPIError: { errorURL: `${origin}${appPath}` },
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

export function createAuth(setup: AuthSetup) {
  return betterAuth(authOptions(setup));
}

export type Auth = ReturnType<typeof createAuth>;

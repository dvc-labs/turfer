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
}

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

export function authOptions({ config, pool, logger }: AuthSetup) {
  const origin = new URL(config.APP_URL).origin;
  const log = logger.child({ module: "auth" });
  // Only the subs that are set: an absent second account is no sub at all,
  // so a profile without a sub can never match it.
  const allowedSubs = new Set([config.GOOGLE_ALLOWED_SUB, config.GOOGLE_ALLOWED_SUB_TWO].filter((sub) => sub !== undefined));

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

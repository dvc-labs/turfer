// Every endpoint of Better Auth, open or closed. Turfer serves only the
// routes on authRoutes (apps/server/src/auth/routes.ts), and every other
// endpoint of the library answers 404. The list below says why each one
// stays closed. An endpoint on neither list fails the test, so a plugin that
// a step turns on, or an update of the library, never opens or adds a route
// unseen: each new endpoint is placed on purpose first.
import { Pool } from "pg";
import { type Auth, createAuth } from "../../apps/server/src/auth/auth.ts";
import { createLogger } from "../../apps/server/src/logger.ts";
import { testConfig } from "../config-fixture.ts";

// An endpoint of the library as a browser can reach it: the key in
// auth.api, one method, and the path under /v1/auth, with :name for a part
// that varies.
export interface Endpoint {
  key: string;
  method: string;
  path: string;
}

// Closed, by method and key, with the reason. The step that opens one moves
// it to authRoutes, through a schema of Turfer.
export const closedEndpoints: Readonly<Record<string, string>> = {
  "GET getSession": "Its answer holds the session token. Turfer reads the session itself (sessions.ts) and answers GET /v1/session.",
  "POST getSession": "Its answer holds the session token. Turfer reads the session itself (sessions.ts) and answers GET /v1/session.",
  "POST signUpEmail": "Registration with e-mail and password comes with step 4.1, with a body from a schema of Turfer.",
  "POST signInEmail": "Sign-in with a password comes with step 4.1, behind the limits of step 4.3.",
  "POST resetPassword": "A forgotten password comes with step 4.4.",
  "POST requestPasswordReset": "A forgotten password comes with step 4.4, with the same answer for every address.",
  "GET requestPasswordResetCallback": "A GET from a link in a mail: such a link only opens a screen, and a click there sends a POST (step 4.4).",
  "POST verifyPassword": "Meant for the server: a check of the password with a session comes with step 4.4, behind its own counter.",
  "GET verifyEmail": "A GET from a link in a mail that changes an account: step 4.8 calls it from a POST of its own.",
  "POST sendVerificationEmail": "Mails come with the mail module of step 4.1, behind a limit.",
  "POST changeEmail": "Changing the e-mail address comes with step 4.8.",
  "POST changePassword": "Changing the password comes with step 4.4, with a fresh session and a counter.",
  "POST updateSession": "A browser never changes its own session.",
  "POST updateUser": "A Turfer changes the account through /v1/me, whose schema says what may change.",
  "POST deleteUser": "Wiping an account is a step of its own, through Turfer.",
  "GET deleteUserCallback": "A GET from a link in a mail that wipes an account: never.",
  "GET listSessions": "Its answer holds every session token of the account; the sessions come with step 4.9, without tokens.",
  "POST revokeSession": "Ending sessions comes with step 4.9, through routes of Turfer.",
  "POST revokeSessions": "Ending sessions comes with step 4.9, through routes of Turfer.",
  "POST revokeOtherSessions": "Ending sessions comes with step 4.9, through routes of Turfer.",
  "POST linkSocialAccount": "Linking comes with step 4.8.",
  "POST unlinkAccount": "Unlinking comes with step 4.8.",
  "GET listUserAccounts": "The linked accounts come with step 4.8.",
  "GET accountInfo": "Reads the profile at the provider with a stored token, and Turfer keeps no token of Google.",
  "POST refreshToken": "Turfer keeps no token of Google, so there is nothing to refresh.",
  "POST getAccessToken": "Turfer keeps no token of Google, so there is nothing to hand out.",
  "POST callbackOAuth": "Google comes back with a GET. A POST to the callback is Apple's way back (step 4.7).",
  "GET ok": "A health check of the library: the server has /healthz.",
  "GET error": "The library's own error page: every failure lands on the page of the app instead (onAPIError).",
};

// The endpoints a browser can reach: each key with a path, once per method.
// One that only the server may call has no route in the library.
export function libraryEndpoints(auth: Pick<Auth, "api">): Endpoint[] {
  return Object.entries(auth.api as unknown as Record<string, { path?: unknown; options?: { method?: unknown; metadata?: { SERVER_ONLY?: unknown } } }>)
    .filter(([, endpoint]) => typeof endpoint.path === "string" && endpoint.options?.metadata?.SERVER_ONLY !== true)
    .flatMap(([key, endpoint]) =>
      [endpoint.options?.method].flat().map((method) => ({ key, method: String(method).toUpperCase(), path: String(endpoint.path) })),
    );
}

// The library of the app, made without a database: its list of endpoints
// asks none.
export function libraryOfTheApp(): Auth {
  return createAuth({
    config: testConfig(),
    pool: new Pool({ connectionString: testConfig().AUTH_DATABASE_URL }),
    logger: createLogger({ write: () => undefined }),
  });
}

// Whether two paths can name the same address: as many parts, and each pair
// of parts the same word, or one of them a part that varies (:id or {id}),
// wherever it stands in either path.
const varies = (part: string) => /^(:\w+|\{\w+\})$/.test(part);

export function samePlace(one: string, other: string): boolean {
  const ours = one.split("/");
  const theirs = other.split("/");
  return ours.length === theirs.length && ours.every((part, index) => {
    const their = theirs[index] ?? "";
    return part === their || varies(part) || varies(their);
  });
}

interface Opened {
  method: string;
  path: string;
  operationId: string;
}

// The endpoints that stand on neither list, as "METHOD key".
export function unplaced(endpoints: readonly Endpoint[], open: readonly Opened[], closed: Readonly<Record<string, string>>): string[] {
  return endpoints
    .filter(
      ({ key, method, path }) =>
        !open.some((route) => route.operationId === key && route.method === method && samePlace(route.path, path)) &&
        !(closed[`${method} ${key}`] ?? "").trim(),
    )
    .map(({ key, method }) => `${method} ${key}`);
}

// The address to try a closed endpoint at: Google's way back for the
// callback, a made-up word for any other part that varies.
export const tryAt = (path: string): string => path.replace(":id", "google").replace(/:\w+/g, "invented");

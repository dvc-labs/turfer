// The web server: the web app, its files, sign-in, the API and a health check.
import { buildHeader } from "@turfer/core";
import { fastify } from "fastify";
import { Kysely, PostgresDialect } from "kysely";
import type { Logger } from "pino";
import { addChangesRoutes } from "./api/changes.ts";
import { addLineColorRoutes } from "./api/line-colors.ts";
import { addLineRouteRoutes } from "./api/line-routes.ts";
import { addLineRoutes } from "./api/lines.ts";
import { addMeRoutes } from "./api/me.ts";
import { sessionRoute } from "./api/openapi.ts";
import { type Api, signedIn } from "./api/profile.ts";
import { addRideRoutes } from "./api/rides.ts";
import { addSegmentRoutes } from "./api/segments.ts";
import { addImportExportRoutes } from "./api/import-export.ts";
import { addSharedDataRoutes } from "./api/shared-data.ts";
import { addStopRoutes } from "./api/stops.ts";
import { addWalletRoutes } from "./api/wallet.ts";
import { type Auth, admittedSubs, appPath, createAuth } from "./auth/auth.ts";
import type { Registration } from "./auth/gate.ts";
import { type HashWork, passwordHashing } from "./auth/passwords.ts";
import { addAuthRoutes } from "./auth/routes.ts";
import { sessionOf } from "./auth/sessions.ts";
import { signUp, signUpBodyLimit } from "./auth/sign-up.ts";
import { type Clock, systemClock } from "./clock.ts";
import type { Config } from "./config.ts";
import { createAppPool, createAuthPool } from "./db/postgres.ts";
import { ApiError, earlyErrors, useErrorFormat } from "./http/errors.ts";
import { limitBodies, serverLimits } from "./http/limits.ts";
import { requireOwnOrigin } from "./http/origin.ts";
import { addRoute, askSessionFirst, trackRoutes } from "./http/routes.ts";
import { noteCipher } from "./notes.ts";
import { createSettings } from "./settings.ts";
import { loadWebApp } from "./web/assets.ts";
import { securityHeaders } from "./web/security-headers.ts";

// Files with a hash in their name never change.
const immutable = "public, max-age=31536000, immutable";
const html = "text/html; charset=utf-8";

// The path of an address, without its query.
const pathOf = (url: string) => url.split("?", 1)[0] ?? "";

// The API and the files of the page answer an address with nothing with a
// code. Any other address is one for a browser, which gets the page and its
// not-found screen. In any spelling, so that no form of /v1 gets a page.
const answersWithCode = (path: string) => /^\/(v1|assets)(\/|$)/i.test(path);

// A test hands in a clock it can set; the server runs on the system's. A
// test with many made-up accounts also hands in the Google accounts that
// may get in; the server takes those of its configuration. A test can
// watch every request that Turfer hands to Better Auth, as the library gets
// it (tests/http/auth-recorder.ts); the server hands them straight on. And a
// test can time or count the hashing of passwords (auth/passwords.ts), and
// slow down the reading of the setting registration.
export function buildApp({
  logger,
  config,
  clock = systemClock,
  admitted = admittedSubs(config),
  watchAuth = (handler) => handler,
  hashWork,
  readRegistration,
}: {
  logger: Logger;
  config: Config;
  clock?: Clock;
  admitted?: ReadonlySet<string>;
  watchAuth?: (handler: Auth["handler"]) => Auth["handler"];
  hashWork?: HashWork;
  readRegistration?: () => Promise<Registration>;
}) {
  const web = loadWebApp();
  const headers = securityHeaders(web.scriptHashes);
  const app = fastify({ loggerInstance: logger, ...serverLimits, ...earlyErrors(headers) });
  useErrorFormat(app, {
    notFoundPage: (request) =>
      (request.method === "GET" || request.method === "HEAD") && !answersWithCode(pathOf(request.url)) ? web.page : undefined,
  });
  // Before the first route, so that none is added unseen.
  trackRoutes(app);

  // Nothing is cached unless a route says otherwise: the app, the API and the
  // admin answer with no-store.
  // Every answer names the build of the page it belongs to: a tab that loaded
  // another build runs older code than this server (apps/web/src/build.ts).
  const named = web.build === null ? {} : { [buildHeader]: web.build };
  app.addHook("onRequest", async (_request, reply) => {
    reply.headers({ ...headers, ...named, "cache-control": "no-store" });
  });
  // After the headers, so that a refusal carries them too.
  requireOwnOrigin(app, config.APP_URL);

  // The rest of the API connects as turfer_app, whose row security shows each
  // profile only its own rows.
  const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool: createAppPool(config.DATABASE_URL, logger) }) });
  app.addHook("onClose", () => db.destroy());

  // Better Auth connects as turfer_auth, and only it. Who may register is a
  // setting of the app, read through the app's own role: the role of sign-in
  // gets no rights in the schema app.
  const authPool = createAuthPool(config.AUTH_DATABASE_URL, logger);
  const settings = createSettings(db, logger);
  const hashing = passwordHashing({ peppers: config.PASSWORD_PEPPERS, ...(hashWork ? { work: hashWork } : {}) });
  const registration = readRegistration ?? (() => settings.get("registration"));
  const auth = createAuth({ config, pool: authPool, logger, admitted, hashing, registration });
  const sessions = { auth, pool: authPool, admitted, log: logger };
  app.addHook("onClose", () => authPool.end());
  const api: Api = { sessions, db, clock, notes: noteCipher(config.NOTE_KEYS), log: logger };
  // Every body is counted before it is parsed, whichever route it is for,
  // and a large one waits for its turn only once its session is known.
  // That answer is for the turn alone: the route asks again once the body is
  // read, as every route does, so a session that ended while the file came
  // in writes nothing (CodeRabbit on the repair). Before the first route.
  limitBodies(app, async (request, reply) => {
    const session = await sessionOf(sessions, request, reply);
    if (!session) throw new ApiError(401, "unauthenticated");
    return session.user.profileId;
  });
  // Before the first route: the session comes before the input of a route.
  askSessionFirst(app, (request, reply) => signedIn(api, request, reply));

  // The page names its files by their hash, and the server has the files of
  // this version only. A copy of the page kept after a rollout would ask for
  // files that are gone: a browser may keep it, but asks at every visit
  // whether it still holds.
  app.get("/", async (_request, reply) => reply.header("cache-control", "no-cache").type(html).send(web.page));

  // The same page: the web app shows sign-in here. It depends on who is
  // signed in, so it is never cached.
  app.get(appPath, async (_request, reply) => reply.type(html).send(web.page));

  // And at every address under /app: the web app picks the screen from the
  // address, so a reload or a link shows the same screen, and an address it
  // does not know its not-found screen. An address has no slash at its end:
  // the 301 keeps the query, and its path starts with /app, so it stays on
  // this site.
  app.get(`${appPath}/*`, async (request, reply) => {
    const path = pathOf(request.url);
    if (!path.endsWith("/")) return reply.type(html).send(web.page);
    return reply.redirect(`${path.replace(/\/+$/, "")}${request.url.slice(path.length)}`, 301);
  });

  // Asked every 10 seconds by the health check, so it writes nothing in the
  // log: two lines each pushed what really happened out of the log within
  // days. Docker and Turfer Monitor show whether the server is up.
  app.get("/healthz", { logLevel: "silent" }, (_request, reply) => reply.send({ status: "ok" }));

  app.get<{ Params: { name: string } }>("/assets/:name", async (request, reply) => {
    const asset = web.files.get(request.params.name);
    if (asset === undefined) {
      return reply.callNotFound();
    }
    return reply.header("cache-control", immutable).type(asset.type).send(asset.body);
  });

  const authHandler = watchAuth(auth.handler);
  addAuthRoutes(app, { handler: authHandler }, config.APP_URL, {
    "/sign-up/email": {
      handler: signUp({
        handler: authHandler,
        pool: authPool,
        registration,
        proxies: config.TRUSTED_PROXIES,
        origin: new URL(config.APP_URL).origin,
        log: logger,
      }),
      bodyLimit: signUpBodyLimit,
    },
  });

  addRoute(app, sessionRoute, async ({ request, reply }) => ({
    signed_in: (await sessionOf(sessions, request, reply)) !== null,
  }));
  addMeRoutes(app, api);
  addRideRoutes(app, api);
  addChangesRoutes(app, api);
  addLineColorRoutes(app, api);
  addWalletRoutes(app, api);
  addLineRoutes(app, api);
  addStopRoutes(app, api);
  addLineRouteRoutes(app, api);
  addSegmentRoutes(app, api);
  addSharedDataRoutes(app, api);
  addImportExportRoutes(app, api);

  return app;
}

export type App = ReturnType<typeof buildApp>;

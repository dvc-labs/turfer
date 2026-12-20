// The web server: the web app, its files, sign-in, the API and a health check.
import { fastify } from "fastify";
import type { Logger } from "pino";
import { sessionRoute } from "./api/openapi.ts";
import { appPath, createAuth } from "./auth/auth.ts";
import { addAuthRoutes, sessionOf } from "./auth/routes.ts";
import type { Config } from "./config.ts";
import { createPool } from "./db/postgres.ts";
import { earlyErrors, useErrorFormat } from "./http/errors.ts";
import { requireOwnOrigin } from "./http/origin.ts";
import { addRoute, trackRoutes } from "./http/routes.ts";
import { loadWebApp } from "./web/assets.ts";
import { securityHeaders } from "./web/security-headers.ts";

// Files with a hash in their name never change.
const immutable = "public, max-age=31536000, immutable";

export function buildApp({ logger, config }: { logger: Logger; config: Config }) {
  const web = loadWebApp();
  const headers = securityHeaders(web.scriptHashes);
  const app = fastify({ loggerInstance: logger, ...earlyErrors(headers) });
  useErrorFormat(app);
  // Before the first route, so that none is added unseen.
  trackRoutes(app);

  // Nothing is cached unless a route says otherwise: the app, the API and the
  // admin answer with no-store.
  app.addHook("onRequest", async (_request, reply) => {
    reply.headers({ ...headers, "cache-control": "no-store" });
  });
  // After the headers, so that a refusal carries them too.
  requireOwnOrigin(app, config.APP_URL);

  // Better Auth connects as turfer_auth, and only it.
  const authPool = createPool(config.AUTH_DATABASE_URL, 5);
  const auth = createAuth({ config, pool: authPool, logger });
  app.addHook("onClose", () => authPool.end());

  app.get("/", async (_request, reply) =>
    reply
      .header("cache-control", "public, max-age=300")
      .type("text/html; charset=utf-8")
      .send(web.page),
  );

  // The same page: the web app shows sign-in here. It depends on who is
  // signed in, so it is never cached.
  app.get(appPath, async (_request, reply) => reply.type("text/html; charset=utf-8").send(web.page));

  app.get("/healthz", (_request, reply) => reply.send({ status: "ok" }));

  app.get<{ Params: { name: string } }>("/assets/:name", async (request, reply) => {
    const asset = web.files.get(request.params.name);
    if (asset === undefined) {
      return reply.callNotFound();
    }
    return reply.header("cache-control", immutable).type(asset.type).send(asset.body);
  });

  addAuthRoutes(app, auth, config.APP_URL);

  addRoute(app, sessionRoute, async ({ request, reply }) => ({
    signed_in: (await sessionOf(auth, request, reply)) !== null,
  }));

  return app;
}

export type App = ReturnType<typeof buildApp>;

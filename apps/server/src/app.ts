// The web server: the web app, its files and a health check.
import { fastify } from "fastify";
import type { Logger } from "pino";
import { earlyErrors, useErrorFormat } from "./http/errors.ts";
import { trackRoutes } from "./http/routes.ts";
import { loadWebApp } from "./web/assets.ts";
import { securityHeaders } from "./web/security-headers.ts";

// Files with a hash in their name never change.
const immutable = "public, max-age=31536000, immutable";

export function buildApp({ logger }: { logger: Logger }) {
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

  app.get("/", async (_request, reply) =>
    reply
      .header("cache-control", "public, max-age=300")
      .type("text/html; charset=utf-8")
      .send(web.page),
  );

  app.get("/healthz", (_request, reply) => reply.send({ status: "ok" }));

  app.get<{ Params: { name: string } }>("/assets/:name", async (request, reply) => {
    const asset = web.files.get(request.params.name);
    if (asset === undefined) {
      return reply.callNotFound();
    }
    return reply.header("cache-control", immutable).type(asset.type).send(asset.body);
  });

  return app;
}

export type App = ReturnType<typeof buildApp>;

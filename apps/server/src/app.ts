// The web server: the coming-soon page, its files and a health check.
import { fastify } from "fastify";
import type { Logger } from "pino";
import { useErrorFormat } from "./http/errors.ts";
import { loadAssets } from "./web/assets.ts";
import { comingSoonPage } from "./web/coming-soon.ts";
import { securityHeaders } from "./web/security-headers.ts";

// Files with a hash in their name never change.
const immutable = "public, max-age=31536000, immutable";

export function buildApp({ logger }: { logger: Logger }) {
  const assets = loadAssets();
  const page = comingSoonPage(assets);
  const app = fastify({ loggerInstance: logger });
  useErrorFormat(app);

  // Nothing is cached unless a route says otherwise: the app, the API and the
  // admin answer with no-store.
  app.addHook("onRequest", async (_request, reply) => {
    reply.headers({ ...securityHeaders, "cache-control": "no-store" });
  });

  app.get("/", async (_request, reply) =>
    reply
      .header("cache-control", "public, max-age=300")
      .type("text/html; charset=utf-8")
      .send(page),
  );

  app.get("/healthz", (_request, reply) => reply.send({ status: "ok" }));

  app.get<{ Params: { name: string } }>("/assets/:name", async (request, reply) => {
    const asset = assets.files.get(request.params.name);
    if (asset === undefined) {
      return reply.callNotFound();
    }
    return reply.header("cache-control", immutable).type(asset.type).send(asset.body);
  });

  return app;
}

export type App = ReturnType<typeof buildApp>;

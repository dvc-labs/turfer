// Every request that changes something must come from a page of Turfer
// itself. A browser names the page that sends a request in the Origin header,
// and a page cannot lie about it. So another site cannot make a visitor's
// browser sign out, or later change a ride, with the visitor's cookie.
// A request without Origin is refused as well: browsers send it with every
// POST, PUT, PATCH and DELETE.
import type { FastifyBaseLogger } from "fastify";
import { ApiError } from "./errors.ts";
import type { AnyApp } from "./routes.ts";

const writes = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function requireOwnOrigin<L extends FastifyBaseLogger>(app: AnyApp<L>, appUrl: string): void {
  const own = new URL(appUrl).origin;
  app.addHook("onRequest", (request) =>
    writes.has(request.method) && request.headers.origin !== own
      ? Promise.reject(new ApiError(403, "origin_not_allowed"))
      : Promise.resolve(),
  );
}

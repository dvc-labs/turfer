// The routes of Better Auth that Turfer serves. Only these reach the library;
// every other address under /v1/auth is answered by Fastify with 404, however
// it is spelled. A list of allowed routes misses nothing a plugin adds later,
// where a list of closed ones would.
import { type ErrorCode, returnAddress, staysSignedIn } from "@turfer/core";
import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from "fastify";
import type { AnyApp, RouteSpec } from "../http/routes.ts";
import { type Auth, authBasePath } from "./auth.ts";

// A route of the library that Turfer serves. operationId is the key of the
// endpoint in auth.api, so that a test can place every endpoint of the
// library on this list or on the closed one. access is what RouteSpec means
// by it: the IDOR coverage reads it, and a route of sign-in on a profile's
// data needs a suite with two users, as any other.
export interface AuthRoute extends Pick<RouteSpec, "operationId" | "access"> {
  method: "GET" | "POST";
  path: `/${string}`;
}

export const authRoutes = [
  // Start of a sign-in: Turfer fills in the request itself, so a browser
  // chooses neither the provider nor the site it is sent back to. It names
  // only the screen it opened, to come back there.
  { method: "POST", path: "/sign-in/social", operationId: "signInSocial", access: "public" },
  // Google sends the browser back here. The state cookie of the start
  // protects it.
  { method: "GET", path: "/callback/google", operationId: "callbackOAuth", access: "public" },
  // Ends the session of its own cookie, and no other.
  { method: "POST", path: "/sign-out", operationId: "signOut", access: "session" },
] as const satisfies readonly AuthRoute[];

// What Turfer asks of the library, whatever the browser sent. Of that, only
// the address to come back to is used, and only as the path of a screen:
// anything else becomes /app (returnAddress in packages/core). A refusal
// comes back to the same screen, where sign-in stands, with a code. And
// whether the session stays signed in, which only a plain true turns on: the
// library keeps it in the encrypted state of the sign-in, and auth.ts reads
// it back when the session is made.
function signIn(sent: unknown): string {
  const address = returnAddress(sent);
  return JSON.stringify({
    provider: "google",
    callbackURL: address,
    errorCallbackURL: address,
    additionalData: { staySignedIn: staysSignedIn(sent) },
  });
}

// Headers that describe the connection, not the request, and the address of
// the visitor, which the library does not get.
const dropped = new Set(["host", "connection", "content-length", "transfer-encoding", "keep-alive", "upgrade", "forwarded"]);

export function webHeaders(request: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined || dropped.has(name) || name.startsWith("x-forwarded-") || name.startsWith("cf-")) continue;
    for (const one of [value].flat()) headers.append(name, one);
  }
  return headers;
}

const codes: Partial<Record<number, ErrorCode>> = {
  400: "bad_request",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
};

// Copies the cookies the library set onto Fastify's answer. A cookie it set
// twice, as when the cookie of a new session follows the switch Stay signed
// in (auth.ts), goes once, as it was set last: a browser would keep that one
// anyway, and the first must not travel along.
export function copyCookies(from: Headers, reply: FastifyReply): void {
  const last = new Map<string, string>();
  for (const cookie of from.getSetCookie()) last.set(cookie.slice(0, cookie.indexOf("=")), cookie);
  if (last.size > 0) reply.header("set-cookie", [...last.values()]);
}

// The library's answer, in Turfer's format: its redirects and cookies as they
// are, and for an error only a code. Its own message is an English sentence,
// so it goes to the log.
async function send(response: Response, reply: FastifyReply, log: FastifyBaseLogger) {
  copyCookies(response.headers, reply);
  const location = response.headers.get("location");
  if (location !== null) reply.header("location", location);

  if (response.status >= 400) {
    const answer: unknown = await response.json().catch(() => null);
    const libraryCode = typeof answer === "object" && answer !== null && "code" in answer ? answer.code : undefined;
    log.warn({ status: response.status, libraryCode }, "Sign-in refused a request");
    return reply.code(response.status).send({ code: codes[response.status] ?? "internal_error" });
  }

  const type = response.headers.get("content-type");
  if (type !== null) reply.type(type);
  return reply.code(response.status).send(await response.text());
}

export function addAuthRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, auth: Pick<Auth, "handler">, appUrl: string): void {
  const origin = new URL(appUrl).origin;

  for (const route of authRoutes) {
    app.route({
      method: route.method,
      url: `${authBasePath}${route.path}`,
      handler: async (request, reply) => {
        // The library sees the address of the route, not the one the browser
        // sent, so no other spelling can lead it to another route. Only
        // Google's way back keeps its query, for the code and the state. A
        // POST goes without one: the library reads names such as callbackURL
        // from the query too, and would follow or check them (finding L18 of
        // the D2 review of step 3.8b).
        const url = new URL(`${authBasePath}${route.path}`, origin);
        if (route.method === "GET") url.search = new URL(request.url, origin).search;
        const headers = webHeaders(request);
        let body: string | undefined;
        if (route.method === "POST") {
          body = route.path === "/sign-in/social" ? signIn(request.body) : "{}";
          headers.set("content-type", "application/json");
        }
        const init = body === undefined ? {} : { body };
        const response = await auth.handler(new Request(url, { method: route.method, headers, ...init }));
        return send(response, reply, request.log);
      },
    });
  }
}

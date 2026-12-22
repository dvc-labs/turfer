// The routes of Better Auth that Turfer serves. Only these reach the library;
// every other address under /v1/auth is answered by Fastify with 404, however
// it is spelled. A list of allowed routes misses nothing a plugin adds later,
// where a list of closed ones would.
import { type ErrorCode, returnAddress } from "@turfer/core";
import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from "fastify";
import type { AnyApp } from "../http/routes.ts";
import { type Auth, authBasePath } from "./auth.ts";

export const authRoutes = [
  // Start of a sign-in: Turfer fills in the request itself, so a browser
  // chooses neither the provider nor the site it is sent back to. It names
  // only the screen it opened, to come back there.
  { method: "POST", path: "/sign-in/social" },
  // Google sends the browser back here.
  { method: "GET", path: "/callback/google" },
  { method: "POST", path: "/sign-out" },
] as const;

// What Turfer asks of the library, whatever the browser sent. Of that, only
// the address to come back to is used, and only as the path of a screen:
// anything else becomes /app (returnAddress in packages/core). A refusal
// comes back to the same screen, where sign-in stands, with a code.
function signIn(sent: unknown): string {
  const address = returnAddress(sent);
  return JSON.stringify({ provider: "google", callbackURL: address, errorCallbackURL: address });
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

// Copies the cookies the library set onto Fastify's answer.
export function copyCookies(from: Headers, reply: FastifyReply): void {
  const cookies = from.getSetCookie();
  if (cookies.length > 0) reply.header("set-cookie", cookies);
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

export function addAuthRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, auth: Auth, appUrl: string): void {
  const origin = new URL(appUrl).origin;

  for (const route of authRoutes) {
    app.route({
      method: route.method,
      url: `${authBasePath}${route.path}`,
      handler: async (request, reply) => {
        // The library sees the address of the route, not the one the browser
        // sent, so no other spelling can lead it to another route.
        const url = new URL(`${authBasePath}${route.path}`, origin);
        url.search = new URL(request.url, origin).search;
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

// The session of the request, or null. The library may renew it: then the
// cookie with the new expiry goes along with the answer.
export async function sessionOf(auth: Auth, request: FastifyRequest, reply: FastifyReply) {
  const { headers, response } = await auth.api.getSession({ headers: webHeaders(request), returnHeaders: true });
  copyCookies(headers, reply);
  return response;
}

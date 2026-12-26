// What one request may make the server hold, and how long it may take to
// arrive.
//
// Fastify reads a body whole and parses it before any route sees it, so also
// before the session is looked at. JSON.parse makes some 40 bytes of memory
// of every value, whatever its size in the body: 5 MiB of {} became over
// 100 MB. Four such imports at once, sent by someone without an account but
// with a made-up session cookie, whose signature the server checks
// asynchronously while the parsed bodies wait, took more memory than the
// server has, and the process died (security review of phase 3, H1).
//
// So every body is counted as it comes in, outside texts: its values and its
// depth. A body with more values than its route allows, or deeper than any
// request of Turfer, is refused with 400 bad_request before it is parsed. An
// ordinary body is at most 64 KiB, and only one large body (an import) is
// read at a time, until it has its answer.
import { Transform } from "node:stream";
import type { FastifyBaseLogger, FastifyRequest, RequestPayload } from "fastify";
import type { AnyApp } from "./routes.ts";

export interface BodyLimit {
  // The most bytes of the body.
  bytes: number;
  // The most values: every list, every object and every comma outside a text.
  values: number;
}

// A body nests at most this deep. An export of Turfer nests five levels (the
// body, the file, a list, a row, its stops); 5 MiB of nested lists took some
// 160 MB to parse (review of step 3.8).
export const mostBodyDepth = 16;

// An ordinary write. The largest the web app sends is a route with 200 stops:
// some 8 KB and 210 values.
export const defaultBodyLimit: BodyLimit = { bytes: 64 * 1024, values: 1_000 };

// The options of fastify() that bound a request.
export const serverLimits = {
  bodyLimit: defaultBodyLimit.bytes,
  // A request must arrive whole within a minute, a 15 MiB import too (some
  // 2.1 Mbit/s). Fastify's default of 0 switched off the limit of Node, so a
  // body sent one byte at a time held its connection, and what it had sent,
  // for as long as the sender liked (security review of phase 3, M3).
  requestTimeout: 60_000,
  // A connection that sits idle while a request runs or its answer is sent.
  // Longer than the request may take to arrive, and than a long import takes.
  connectionTimeout: 120_000,
  // Fastify's own default: longer than a proxy keeps an idle connection to it.
  keepAliveTimeout: 72_000,
  // Options of Node's server. The headers must arrive within 30 seconds.
  // Node checks a body against requestTimeout only once headersTimeout has
  // passed as well, so headersTimeout is never the longer one (Fastify sets
  // requestTimeout after making the server, past Node's own check of that).
  // Node looks for requests past their time every 5 seconds (default 30).
  http: { headersTimeout: 30_000, connectionsCheckingInterval: 5_000 },
} as const;

// addRoute puts a route's own limit in its config under this key.
export const routeBodyLimit = Symbol("bodyLimit");

function limitOf(request: FastifyRequest): BodyLimit {
  const config: object = request.routeOptions.config;
  const own = (config as Record<symbol, BodyLimit | undefined>)[routeBodyLimit];
  return own ?? defaultBodyLimit;
}

const tooMuch = (message: string) => Object.assign(new Error(message), { statusCode: 400 });

// The body as it comes in, refused as soon as it holds more than the limit
// allows. It only counts: the bytes go on unchanged.
export function countedBody(payload: RequestPayload, limit: BodyLimit): RequestPayload {
  let depth = 0;
  let values = 0;
  let inText = false;
  let escaped = false;
  const counted: RequestPayload = new Transform({
    transform(chunk: Buffer, _encoding, next) {
      for (const byte of chunk) {
        if (inText) {
          if (escaped) escaped = false;
          else if (byte === 0x5c) escaped = true;
          else if (byte === 0x22) inText = false;
          continue;
        }
        if (byte === 0x22) inText = true;
        else if (byte === 0x5b || byte === 0x7b) {
          depth++;
          values++;
        } else if (byte === 0x5d || byte === 0x7d) depth--;
        else if (byte === 0x2c) values++;
        if (depth > mostBodyDepth) {
          next(tooMuch("The body nests deeper than any request of Turfer"));
          return;
        }
        if (values > limit.values) {
          next(tooMuch("The body holds more values than its route allows"));
          return;
        }
      }
      // Fastify compares what came in with Content-Length.
      if (payload.receivedEncodedLength !== undefined) counted.receivedEncodedLength = payload.receivedEncodedLength;
      next(null, chunk);
    },
  });
  // Fastify listens for the refusal when it reads the body. A body it does
  // not read, such as one of a type it does not parse, still flows through
  // here: its refusal must not become an error that nothing handles, which
  // would stop the server.
  counted.on("error", () => undefined);
  return payload.pipe(counted as Transform);
}

// One at a time, in the order they came. Entering gives the way out, which
// hands the turn to the next one.
function oneAtATime() {
  let busy = false;
  const waiting: (() => void)[] = [];
  const handOver = () => {
    const next = waiting.shift();
    if (next) next();
    else busy = false;
  };
  return async (): Promise<() => void> => {
    if (busy) await new Promise<void>((resolve) => waiting.push(resolve));
    else busy = true;
    let left = false;
    return () => {
      if (left) return;
      left = true;
      handOver();
    };
  };
}

// A body that says it is larger than its limit is refused by Fastify from
// that header alone, without reading it, so it needs no turn.
function saysTooLarge(request: FastifyRequest, limit: BodyLimit) {
  const length = Number(request.headers["content-length"]);
  return Number.isFinite(length) && length > limit.bytes;
}

// A limit that lets in more than an ordinary body, in bytes or in values.
// Only such a body waits for its turn: a route with a smaller limit of its
// own, such as a sign-in, never queues behind an import.
function takesLargeBodies(limit: BodyLimit) {
  return limit.bytes > defaultBodyLimit.bytes || limit.values > defaultBodyLimit.values;
}

// Call this before the first route is added: every body of the app, also of
// a route outside addRoute or an address that has nothing, is counted.
export function limitBodies<L extends FastifyBaseLogger>(app: AnyApp<L>): void {
  const largeBody = oneAtATime();
  app.addHook("preParsing", async (request, reply, payload) => {
    const limit = limitOf(request);
    // A large body waits here, before a byte is read, until the large body
    // before it has its answer or its connection closed; so does the next
    // one after it.
    if (takesLargeBodies(limit) && !saysTooLarge(request, limit)) {
      const turn = largeBody();
      reply.raw.once("close", () => void turn.then((leave) => leave()));
      await turn;
    }
    return countedBody(payload, limit);
  });
}

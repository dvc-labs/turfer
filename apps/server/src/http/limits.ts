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
// read at a time, until it has its answer, and only for someone signed in.
import { Transform } from "node:stream";
import type { FastifyBaseLogger, FastifyReply, FastifyRequest, RequestPayload } from "fastify";
import { ApiError } from "./errors.ts";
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

// One at a time, in the order they came. Entering gives the turn, once it
// comes, and the way out: out of the turn, which goes to the next one, or
// out of the queue while it still waits. One that left the queue counts no
// more: four that went while they waited filled it until the turn came to
// each of them, and every other account got server_busy (CodeRabbit on the
// repair).
function oneAtATime() {
  let busy = false;
  const waiting: (() => void)[] = [];
  const handOver = () => {
    const next = waiting.shift();
    if (next) next();
    else busy = false;
  };
  return {
    // How many wait for the turn, besides the one that has it.
    waiting: () => waiting.length,
    enter(): { turn: Promise<void>; leave: () => void } {
      let state: "waits" | "has" | "left" = busy ? "waits" : "has";
      busy = true;
      let come = () => undefined as void;
      const turn = new Promise<void>((resolve) => (come = resolve));
      const take = () => {
        state = "has";
        come();
      };
      if (state === "has") come();
      else waiting.push(take);
      const leave = () => {
        if (state === "left") return;
        if (state === "waits") {
          waiting.splice(waiting.indexOf(take), 1);
          // Whoever waits for this turn goes on, and reads a body that is gone.
          come();
        } else handOver();
        state = "left";
      };
      return { turn, leave };
    },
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
// own, such as a sign-in, never queues behind an import. Such a route needs
// a session (addRoute refuses one without).
export function takesLargeBodies(limit: BodyLimit): boolean {
  return limit.bytes > defaultBodyLimit.bytes || limit.values > defaultBodyLimit.values;
}

// How many large bodies may wait for the turn, besides the one being read:
// each holds a connection, never a byte of its body. Each account has one
// place, so it takes as many accounts to fill it.
export const mostWaitingLargeBodies = 4;

// The seconds a large body that found no place is told to wait: a turn is
// held at most as long as a request may take to arrive, and the work after.
export const busyRetryAfter = serverLimits.requestTimeout / 1_000;

// The account a request is for, from its session; it refuses a request
// without one itself (401 unauthenticated).
export type AccountOf = (request: FastifyRequest, reply: FastifyReply) => Promise<string>;

// Call this before the first route is added: every body of the app, also of
// a route outside addRoute or an address that has nothing, is counted.
//
// A large body (an import) asks for its session first, before anything of
// its body is read: only one is read at a time, and a visitor without an
// account who sent one a byte at a time held that turn until its time ran
// out, while every import of a Turfer waited behind it (review of the whole
// code). Only one that says it is too large is refused before, from that
// header alone. Then each account has one place, on the turn or waiting for
// it, and the queue a limit: past either, server_busy (503) with
// Retry-After, at once. The answer of the session is for the turn alone:
// the route asks again once the body is read. All other bodies keep the
// order of api/client.md: their limits first, which need no database, then
// the session.
export function limitBodies<L extends FastifyBaseLogger>(app: AnyApp<L>, accountOf: AccountOf): void {
  const largeBody = oneAtATime();
  // The accounts with a large body on the turn or waiting for it.
  const placed = new Set<string>();
  // The way out of the turn and the place of each request that took them.
  const taken = new WeakMap<FastifyRequest, () => void>();
  app.addHook("preParsing", async (request, reply, payload) => {
    const limit = limitOf(request);
    // A body that says it is too large is refused from that header alone,
    // without a byte read: it needs no session, which costs a question to
    // the database of sign-in, and no turn (CodeRabbit on the repair).
    if (!takesLargeBodies(limit) || saysTooLarge(request, limit)) return countedBody(payload, limit);
    // Heard before the session is asked: a connection that closes while it
    // is asked takes no place and no turn. Heard only after, the close had
    // already been, and the place and the turn were held for good (Codex on
    // the repair). A close frees them only while no body is read whole: a
    // body that breaks off is never worked on. Once the body is in, they go
    // with the answer (onSend below).
    let closed = false;
    let read = false;
    let free = () => undefined as void;
    reply.raw.once("close", () => {
      closed = true;
      if (!read) free();
    });
    const account = await accountOf(request, reply);
    if (!closed) {
      if (placed.has(account) || largeBody.waiting() >= mostWaitingLargeBodies) {
        reply.header("retry-after", String(busyRetryAfter));
        throw new ApiError(503, "server_busy");
      }
      placed.add(account);
      // It waits here, before a byte is read, until the large body before it
      // has its answer written, or its connection closed before that body was
      // read whole; so does the next one after it.
      const { turn, leave } = largeBody.enter();
      let freed = false;
      // Once only: a later call would take away the place of the next body
      // of the same account.
      free = () => {
        if (freed) return;
        freed = true;
        placed.delete(account);
        leave();
      };
      taken.set(request, free);
      await turn;
    }
    const body = countedBody(payload, limit);
    body.once("end", () => (read = true));
    return body;
  });
  // Once a large body is read whole, its turn and the place of its account
  // go when its answer is written: the route answered, refused or failed.
  // Not when its connection closes: Fastify still works on a body it read
  // after its sender hung up, and the same account could then send the next
  // one at once, so that imports of some 200 MB each piled up in memory
  // (found while reading in for step 4.1c). And not before the answer is
  // written: until then the answer holds the request and its body, and a
  // sender that reads no answer kept a parsed import in memory after its
  // turn went on (the review of step 4.1c). A route of addRoute always
  // answers, also after its sender hung up: it returns its answer, which
  // Fastify sends whatever the connection did. A response emits close once
  // it is written or its connection is gone; gone already, it emits none.
  app.addHook("onSend", async (request, reply, payload) => {
    const free = taken.get(request);
    if (free) {
      taken.delete(request);
      if (reply.raw.destroyed || reply.raw.writableFinished) free();
      else reply.raw.once("close", free);
    }
    return payload;
  });
}

// What a request may make the server hold. JSON.parse makes some 40 bytes of
// memory of every value, so a body of 5 MiB full of {} took over 100 MB, and
// four of them at once, with a made-up session cookie, stopped the server
// before the session was even looked at (security review of phase 3, H1).
// Every body is therefore read with a count of its values and its depth, and
// refused before it is parsed when it holds more than its route allows; an
// ordinary body is at most 64 KiB; and only one large body (an import) is
// read at a time. The server also gives up on a request that does not
// arrive in time (M3).
import { randomUUID } from "node:crypto";
import { type AddressInfo, connect } from "node:net";
import { Readable } from "node:stream";
import { exportFormat, readExport } from "@turfer/core";
import { type FastifyReply, type FastifyRequest, fastify } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { importBodyLimit } from "../../apps/server/src/api/openapi.ts";
import { type App, buildApp } from "../../apps/server/src/app.ts";
import { ApiError, earlyErrors, useErrorFormat } from "../../apps/server/src/http/errors.ts";
import { type BodyLimit, busyRetryAfter, countedBody, defaultBodyLimit, limitBodies, mostBodyDepth, mostWaitingLargeBodies, serverLimits } from "../../apps/server/src/http/limits.ts";
import { addRoute } from "../../apps/server/src/http/routes.ts";
import { createLogger } from "../../apps/server/src/logger.ts";
import { testConfig } from "../config-fixture.ts";

const quiet = () => createLogger({ write: () => undefined });
const origin = new URL(testConfig().APP_URL).origin;
// A made-up session cookie of the right shape: the server checks its
// signature asynchronously, which kept every parsed body alive meanwhile.
const madeUpCookie = `__Host-turfer.session_token=x.${"A".repeat(43)}=`;

let opened: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  for (const app of opened) await app.close();
  opened = [];
});

function realApp(): App {
  const app = buildApp({ logger: quiet(), config: testConfig() });
  opened.push(app);
  return app;
}

// "ok", or how the counted body was refused.
async function read(text: string, limit: BodyLimit): Promise<string> {
  try {
    for await (const chunk of countedBody(Readable.from([Buffer.from(text)]), limit)) void chunk;
    return "ok";
  } catch (error) {
    const { statusCode, message } = error as { statusCode?: number; message: string };
    return `${String(statusCode)} ${message}`;
  }
}

// N empty objects in a list: the costliest body per byte.
const emptyObjects = (count: number) => `[${Array.from({ length: count }, () => "{}").join(",")}]`;

describe("counting a body as it comes in", () => {
  it("counts every list, every object and every comma, outside texts only", async () => {
    const limit = { bytes: 1024, values: 4 };

    expect(await read(`{"a":[1,2],"b":"x"}`, limit)).toBe("ok");
    expect(await read(`{"a":[1,2,3],"b":"x"}`, limit)).toMatch(/^400 /);
    // Brackets and commas in a text are no values, also after an escaped quote.
    expect(await read(`{"a":"[{,,,,}]\\"[,,,,]"}`, limit)).toBe("ok");
  });

  it("refuses a body that nests deeper than any request of Turfer", async () => {
    const limit = { bytes: 1024, values: 1_000 };

    expect(await read(`${"[".repeat(mostBodyDepth)}${"]".repeat(mostBodyDepth)}`, limit)).toBe("ok");
    expect(await read(`${"[".repeat(mostBodyDepth + 1)}${"]".repeat(mostBodyDepth + 1)}`, limit)).toMatch(/^400 /);
  });

  // The limit is a choice: 15 MiB is what the memory of the container holds
  // with room to spare (api/openapi.ts). A change to it is a new measurement.
  it("lets an import be 15 MiB, with one value per 12 bytes", () => {
    expect(importBodyLimit).toEqual({ bytes: 15 * 1024 * 1024, values: 1_310_720 });
  });

  // The densest file Turfer writes is a list of lines: one value per 15 bytes.
  // The import must take every such file that fits in its bytes, so that the
  // import itself says what is wrong with it, such as line_limit_reached.
  // Version 1 of the format holds at most 100,000 rows of a kind, and that
  // many lines no longer fill 15 MiB: the densest file that is still an
  // export is full of lines, and of stops for the rest.
  it("takes the densest export that fits in the import's bytes", async () => {
    const mostOfAKind = 100_000;
    const file = {
      format: exportFormat,
      version: 1,
      lines: [] as { id: string }[],
      stops: [] as { id: string }[],
      routes: [],
      segments: [],
      wallet: [],
      rides: [],
    };
    const line = () => ({ id: randomUUID(), public_number: "1", mode: "bus", color: null });
    // Two stops of one name are one stop, which no export holds: each has
    // a name of its own, all as long.
    let stops = 0;
    const stop = () => ({ id: randomUUID(), name: (stops++).toString(36).padStart(4, "0"), municipality: null });
    const body = () => JSON.stringify({ file, keep_file: [] });
    let room = importBodyLimit.bytes - body().length;
    // As many rows of a kind as fit, each with the comma before the next.
    const fill = <R>(rows: R[], make: () => R) => {
      const one = JSON.stringify(make()).length + 1;
      const count = Math.min(mostOfAKind, Math.floor(room / one));
      for (let at = 0; at < count; at++) rows.push(make());
      room -= count * one;
      return one;
    };
    fill(file.lines, line);
    const one = fill(file.stops, stop);
    const text = body();

    expect(file.lines).toHaveLength(mostOfAKind);
    expect(file.stops.length).toBeGreaterThan(0);
    expect(file.stops.length).toBeLessThan(mostOfAKind);
    expect(text.length).toBeLessThanOrEqual(importBodyLimit.bytes);
    expect(text.length).toBeGreaterThan(importBodyLimit.bytes - one);
    expect(readExport(file).ok).toBe(true);
    expect(await read(text, importBodyLimit)).toBe("ok");
  });

  it("refuses an import body that only fills its bytes with empty objects", async () => {
    const text = `{"keep_file":[],"file":${emptyObjects(Math.floor((importBodyLimit.bytes - 30) / 3))}}`;

    expect(text.length).toBeLessThanOrEqual(importBodyLimit.bytes);
    expect(await read(text, importBodyLimit)).toMatch(/^400 /);
  });

  // The largest ordinary write is a route with 200 stops: some 210 values.
  it("gives an ordinary body room for the largest write of the web app", () => {
    expect(defaultBodyLimit.values).toBeGreaterThanOrEqual(1_000);
    expect(defaultBodyLimit.bytes).toBe(64 * 1024);
  });
});

describe("the bodies of the real app", () => {
  // A body within the limits reaches the session, which needs a database:
  // tests/database/heavy-bodies.test.ts shows those answers.
  const put = (payload: string, type = "application/json") =>
    realApp().inject({ method: "PUT", url: "/v1/me", headers: { origin, "content-type": type, cookie: madeUpCookie }, payload });

  it("refuses an ordinary body larger than 64 KiB with payload_too_large", async () => {
    const response = await put(JSON.stringify({ theme: "dark", base_version: 0, pad: "x".repeat(64 * 1024) }));

    expect(response.statusCode).toBe(413);
    expect(response.json()).toEqual({ code: "payload_too_large" });
  });

  it("refuses an ordinary body with more values than any write, before the session", async () => {
    const response = await put(`{"theme":"dark","base_version":0,"junk":${emptyObjects(defaultBodyLimit.values)}}`);

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code: "bad_request" });
  });

  it.each([
    ["the start of a sign-in", "/v1/auth/sign-in/social"],
    ["an address that has nothing", "/v1/nothing-here"],
  ])("counts the body of %s too", async (_name, url) => {
    const response = await realApp().inject({
      method: "POST",
      url,
      headers: { origin, "content-type": "application/json" },
      payload: `{"return_to":"/app","junk":${emptyObjects(defaultBodyLimit.values)}}`,
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code: "bad_request" });
  });

  // Fastify does not read a body of a type it does not parse, but the body
  // still flows through the count. Its refusal there must not become an
  // error that nothing handles: that would stop the server.
  it("answers a body of a type it does not read, however many values it holds", async () => {
    const errors: unknown[] = [];
    const record = (error: unknown) => void errors.push(error);
    process.on("uncaughtException", record);
    try {
      const response = await put(`<a>${"[{},".repeat(defaultBodyLimit.values)}</a>`, "application/xml");
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(response.statusCode).toBe(415);
      expect(response.json()).toEqual({ code: "unsupported_media_type" });
      expect(errors).toEqual([]);
    } finally {
      process.off("uncaughtException", record);
    }
  });

  // An import asks for its session before its body is read, also one that
  // would be refused for its values: the session needs the database, so
  // tests/database/import-export.test.ts ("the turn of an import") shows it.
});

// The account of a request in these tests: the header x-account, as the
// session of the real app. Without it the request is refused as having no
// session.
const accountByHeader = (request: FastifyRequest) => {
  const account = request.headers["x-account"];
  if (typeof account !== "string") return Promise.reject(new ApiError(401, "unauthenticated"));
  return Promise.resolve(account);
};

describe("a large body", () => {
  // A route with a large body that waits until the test lets it answer, and
  // the order in which bodies were parsed and answered.
  function waitingApp(accountOf: (request: FastifyRequest, reply: FastifyReply) => Promise<string> = accountByHeader) {
    const app = fastify({ loggerInstance: quiet() });
    opened.push(app);
    useErrorFormat(app);
    limitBodies(app, accountOf);
    const events: string[] = [];
    const answers = new Map<string, () => void>();
    app.addHook("preValidation", (request, _reply, done) => {
      events.push(`parsed ${String((request.body as { name?: unknown }).name)}`);
      done();
    });
    addRoute(
      app,
      {
        method: "post",
        path: "/v1/large",
        operationId: "postLarge",
        access: "session",
        body: z.object({ name: z.string() }),
        response: z.object({ name: z.string() }),
        bodyLimit: { bytes: 1024 * 1024, values: 10_000 },
      },
      ({ body }) =>
        new Promise((resolve) =>
          answers.set(body.name, () => {
            events.push(`answered ${body.name}`);
            resolve({ name: body.name });
          }),
        ),
    );
    // A route with a limit of its own that is smaller than an ordinary
    // body's, as a sign-in of phase 4 may have. It answers at once.
    addRoute(
      app,
      {
        method: "post",
        path: "/v1/small",
        operationId: "postSmall",
        access: "public",
        body: z.object({ name: z.string() }),
        response: z.object({ name: z.string() }),
        bodyLimit: { bytes: 4 * 1024, values: 100 },
      },
      ({ body }) => {
        events.push(`answered ${body.name}`);
        return Promise.resolve({ name: body.name });
      },
    );
    // A route that takes no more bytes than an ordinary body, but more values:
    // parsed, that is more memory, so it waits like a large body.
    addRoute(
      app,
      {
        method: "post",
        path: "/v1/many",
        operationId: "postMany",
        access: "session",
        body: z.object({ name: z.string() }),
        response: z.object({ name: z.string() }),
        bodyLimit: { bytes: defaultBodyLimit.bytes, values: 5_000 },
      },
      ({ body }) => {
        events.push(`answered ${body.name}`);
        return Promise.resolve({ name: body.name });
      },
    );
    // Each body of its own account, unless the test names one; null for a
    // visitor without a session.
    const headersOf = (account: string | null) => (account === null ? {} : { "x-account": account });
    const post = (name: string, account: string | null = name) => app.inject({ method: "POST", url: "/v1/large", headers: headersOf(account), payload: { name } });
    const postSmall = (name: string) => app.inject({ method: "POST", url: "/v1/small", payload: { name } });
    const postMany = (name: string, account: string | null = name) => app.inject({ method: "POST", url: "/v1/many", headers: headersOf(account), payload: { name } });
    const until = async (check: () => boolean) => {
      while (!check()) await new Promise((resolve) => setTimeout(resolve, 5));
    };
    return { app, post, postSmall, postMany, events, answers, until };
  }

  it("is read only once the large body before it has its answer", async () => {
    const { post, events, answers, until } = waitingApp();

    const first = post("first");
    await until(() => answers.has("first"));
    const second = post("second");
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(events).toEqual(["parsed first"]);
    answers.get("first")?.();
    await first;
    await until(() => answers.has("second"));
    answers.get("second")?.();
    await second;

    expect(events).toEqual(["parsed first", "answered first", "parsed second", "answered second"]);
  });

  it("never holds up a route whose own limit is smaller than an ordinary body's", async () => {
    const { post, postSmall, events, answers, until } = waitingApp();

    const large = post("large");
    await until(() => answers.has("large"));
    const small = await Promise.race([
      postSmall("small").then((answer) => answer.statusCode),
      new Promise((resolve) => setTimeout(() => resolve("still waiting"), 500)),
    ]);

    expect(small).toBe(200);
    expect(events).toEqual(["parsed large", "parsed small", "answered small"]);
    answers.get("large")?.();
    expect((await large).statusCode).toBe(200);
  });

  it("holds up a route that takes more values than an ordinary body, even in as many bytes", async () => {
    const { post, postMany, events, answers, until } = waitingApp();

    const large = post("large");
    await until(() => answers.has("large"));
    const many = postMany("many");
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(events).toEqual(["parsed large"]);
    answers.get("large")?.();
    await large;
    expect((await many).statusCode).toBe(200);
    expect(events).toEqual(["parsed large", "answered large", "parsed many", "answered many"]);
  });

  it("frees its turn, and the place of its account, when it is refused", async () => {
    const { app, post, events, answers, until } = waitingApp();

    const refused = await app.inject({ method: "POST", url: "/v1/large", headers: { "content-type": "application/json", "x-account": "a" }, payload: emptyObjects(20_000) });
    expect(refused.statusCode).toBe(400);

    const next = post("next", "a");
    await until(() => answers.has("next"));
    answers.get("next")?.();

    expect((await next).statusCode).toBe(200);
    expect(events).toEqual(["parsed next", "answered next"]);
  });

  // The turn is what a visitor could take from every Turfer, so only someone
  // with a session waits for it: without one, the answer is 401 before a
  // byte of the body is read (found in a review of the whole code).
  it("asks for the session before it waits for its turn, and reads nothing of a body without one", async () => {
    const { post, events, answers, until } = waitingApp();

    const first = post("first");
    await until(() => answers.has("first"));
    const anonymous = await post("anonymous", null);

    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toEqual({ code: "unauthenticated" });
    expect(events).toEqual(["parsed first"]);
    answers.get("first")?.();
    expect((await first).statusCode).toBe(200);
  });

  it("gives an account one place: its next large body, while one is on its way, is refused with server_busy", async () => {
    const { post, postMany, events, answers, until } = waitingApp();

    const first = post("first", "a");
    await until(() => answers.has("first"));
    const refusals = [await post("again", "a"), await postMany("many", "a")];

    for (const refused of refusals) {
      expect(refused.statusCode).toBe(503);
      expect(refused.json()).toEqual({ code: "server_busy" });
      expect(refused.headers["retry-after"]).toBe(String(busyRetryAfter));
    }
    expect(events).toEqual(["parsed first"]);
    answers.get("first")?.();
    await first;
    // Its place is free again once its body has its answer.
    const next = post("next", "a");
    await until(() => answers.has("next"));
    answers.get("next")?.();
    expect((await next).statusCode).toBe(200);
  });

  it(`lets ${String(mostWaitingLargeBodies)} large bodies wait for their turn, and refuses the next one with server_busy`, async () => {
    const { post, events, answers, until } = waitingApp();

    const first = post("first");
    await until(() => answers.has("first"));
    const names = Array.from({ length: mostWaitingLargeBodies }, (_, index) => `waiting ${String(index)}`);
    const waiting = names.map((name) => post(name));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const refused = await post("one too many");

    expect(refused.statusCode).toBe(503);
    expect(refused.json()).toEqual({ code: "server_busy" });
    expect(refused.headers["retry-after"]).toBe(String(busyRetryAfter));
    // The ones that wait get their turn, one by one.
    answers.get("first")?.();
    const done = new Set<string>();
    while (done.size < names.length) {
      await until(() => names.some((name) => answers.has(name) && !done.has(name)));
      const name = names.find((each) => answers.has(each) && !done.has(each)) ?? "";
      done.add(name);
      answers.get(name)?.();
    }
    expect((await Promise.all([first, ...waiting])).map((answer) => answer.statusCode)).toEqual(Array<number>(names.length + 1).fill(200));
    expect(events).not.toContain("parsed one too many");
  });

  // Found by CodeRabbit (Change Stack): a body that says it is too large is
  // refused from that header alone, so it asks no session, which costs a
  // question to the database of sign-in.
  it("refuses a body that says it is too large without asking its session", async () => {
    let asked = 0;
    const { app } = waitingApp((request) => {
      asked++;
      return accountByHeader(request);
    });
    const answer = await app.inject({ method: "POST", url: "/v1/large", headers: { "content-type": "application/json" }, payload: `{"name":"${"x".repeat(1024 * 1024)}"}` });

    expect(answer.statusCode).toBe(413);
    expect(answer.json()).toEqual({ code: "payload_too_large" });
    expect(asked).toBe(0);
  });

  // Found by CodeRabbit on the repair: a body that went while it waited for
  // its turn kept its place in the queue until the turn came to it, so four
  // that went filled the queue and every other account got server_busy.
  it("takes a body that went while it waited out of the queue at once", async () => {
    const asked: Promise<void>[] = [];
    const gone: Promise<void>[] = [];
    const { app, post, answers, until } = waitingApp((request, reply) => {
      if (String(request.headers["x-account"]).startsWith("goes")) {
        gone.push(new Promise((resolve) => reply.raw.once("close", () => resolve())));
        asked.push(Promise.resolve());
      }
      return accountByHeader(request);
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;
    const first = post("first");
    await until(() => answers.has("first"));
    const goers = Array.from({ length: mostWaitingLargeBodies }, (_, at) => {
      const socket = connect(port, "127.0.0.1", () =>
        socket.write(`POST /v1/large HTTP/1.1\r\nHost: x\r\nX-Account: goes ${String(at)}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"n`),
      );
      socket.on("error", () => undefined);
      return socket;
    });
    await until(() => asked.length === mostWaitingLargeBodies);
    await new Promise((resolve) => setTimeout(resolve, 20));
    for (const socket of goers) socket.destroy();
    await Promise.all(gone);

    const fresh = post("fresh");
    const early = await Promise.race([fresh.then((answer) => answer.statusCode), new Promise((resolve) => setTimeout(() => resolve("waits"), 100))]);
    expect(early).toBe("waits");
    answers.get("first")?.();
    await first;
    await until(() => answers.has("fresh"));
    answers.get("fresh")?.();
    expect((await fresh).statusCode).toBe(200);
  });

  // Found while reading in for step 4.1c: the turn and the place of the
  // account were freed when the connection closed, while Fastify still
  // worked on the body it had read. A sender that hung up once its file was
  // read let the same account send the next one at once, and imports of
  // some 200 MB each piled up in the memory of the server (as H1, with a
  // session). Both now stay taken until the answer goes out.
  it("holds its turn, and the place of its account, until its work is done, also when its sender hung up", async () => {
    const { app, post, events, answers, until } = waitingApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;
    const body = JSON.stringify({ name: "first" });
    const gone = connect(port, "127.0.0.1", () =>
      gone.write(
        `POST /v1/large HTTP/1.1\r\nHost: x\r\nX-Account: hung-up\r\nContent-Type: application/json\r\nContent-Length: ${String(Buffer.byteLength(body))}\r\n\r\n${body}`,
      ),
    );
    gone.on("error", () => undefined);
    await until(() => answers.has("first"));
    gone.destroy();
    await new Promise((resolve) => setTimeout(resolve, 50));

    const again = post("again", "hung-up");
    const other = post("other");
    const refused = await Promise.race([again, new Promise<"still waiting">((resolve) => setTimeout(() => resolve("still waiting"), 500))]);

    expect(refused === "still waiting" ? refused : [refused.statusCode, refused.json<{ code: string }>().code]).toEqual([503, "server_busy"]);
    expect(events).toEqual(["parsed first"]);
    answers.get("first")?.();
    await until(() => answers.has("other"));
    answers.get("other")?.();
    expect((await other).statusCode).toBe(200);
    expect(events).toEqual(["parsed first", "answered first", "parsed other", "answered other"]);
  });

  // The answer holds the body it came from until it is written: a sender
  // that reads no answer kept a parsed import in memory after its turn
  // went to the next one (the review of step 4.1c). The turn goes once the
  // answer is written, or its connection is gone.
  it("holds its turn until its answer is written, also for a sender that reads no answer", async () => {
    const app = fastify({ loggerInstance: quiet() });
    opened.push(app);
    useErrorFormat(app);
    limitBodies(app, accountByHeader);
    addRoute(
      app,
      {
        method: "post",
        path: "/v1/large",
        operationId: "postLarge",
        access: "session",
        body: z.object({ name: z.string() }),
        response: z.object({ name: z.string() }),
        bodyLimit: { bytes: 1024 * 1024, values: 10_000 },
      },
      // An answer far larger than what the connection takes while nobody
      // reads it.
      ({ body }) => Promise.resolve({ name: body.name === "unread" ? "x".repeat(64 * 1024 * 1024) : body.name }),
    );
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;
    const body = JSON.stringify({ name: "unread" });
    const unread = connect(port, "127.0.0.1", () => {
      unread.pause();
      unread.write(
        `POST /v1/large HTTP/1.1\r\nHost: x\r\nX-Account: unread\r\nContent-Type: application/json\r\nContent-Length: ${String(Buffer.byteLength(body))}\r\n\r\n${body}`,
      );
    });
    unread.on("error", () => undefined);
    await new Promise((resolve) => setTimeout(resolve, 500));

    const other = app.inject({ method: "POST", url: "/v1/large", headers: { "x-account": "other" }, payload: { name: "other" } });
    const meanwhile = await Promise.race([other.then(() => "answered"), new Promise((resolve) => setTimeout(() => resolve("waiting"), 500))]);
    unread.destroy();

    expect(meanwhile).toBe("waiting");
    expect((await other).statusCode).toBe(200);
  });

  // A body that never arrives whole has no work after it: its turn and its
  // place go as soon as the server gives up reading it.
  it("frees its turn, and the place of its account, when its sender hangs up in the middle of its body", async () => {
    const { app, post, events, answers, until } = waitingApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;
    const gone = connect(port, "127.0.0.1", () =>
      gone.write(`POST /v1/large HTTP/1.1\r\nHost: x\r\nX-Account: halfway\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"name":`),
    );
    gone.on("error", () => undefined);
    await new Promise((resolve) => setTimeout(resolve, 50));
    gone.destroy();
    await new Promise((resolve) => setTimeout(resolve, 50));

    const next = post("next", "halfway");
    await until(() => answers.has("next"));
    answers.get("next")?.();

    expect((await next).statusCode).toBe(200);
    expect(events).toEqual(["parsed next", "answered next"]);
  });

  // Found by Codex on the repair: a sender that closed its connection while
  // its session was still asked heard nothing of it, took its place and the
  // turn after, and held both for good, since the close had already been.
  it("takes no turn for a request whose connection closed while its session was asked", async () => {
    // The first session of "slow" is asked until the test answers it, once
    // the server heard the connection close; every later one at once.
    let asked = () => undefined as void;
    const askedOnce = new Promise<void>((resolve) => (asked = resolve));
    let closed = () => undefined as void;
    const closedOnce = new Promise<void>((resolve) => (closed = resolve));
    let answerSession = () => undefined as void;
    let times = 0;
    const app = fastify({ loggerInstance: quiet() });
    opened.push(app);
    useErrorFormat(app);
    limitBodies(app, (request, reply) => {
      if (request.headers["x-account"] !== "slow" || ++times > 1) return accountByHeader(request);
      reply.raw.once("close", closed);
      asked();
      return new Promise<string>((resolve) => (answerSession = () => resolve("slow")));
    });
    addRoute(
      app,
      {
        method: "post",
        path: "/v1/large",
        operationId: "postLarge",
        access: "session",
        body: z.object({ name: z.string() }),
        response: z.object({ name: z.string() }),
        bodyLimit: { bytes: 1024 * 1024, values: 10_000 },
      },
      ({ body }) => Promise.resolve({ name: body.name }),
    );
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;
    const gone = connect(port, "127.0.0.1", () =>
      gone.write(`POST /v1/large HTTP/1.1\r\nHost: x\r\nX-Account: slow\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"n`),
    );
    gone.on("error", () => undefined);
    await askedOnce;
    gone.destroy();
    await closedOnce;
    answerSession();
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The same account gets the turn at once: neither its place nor the
    // turn was kept for the request that went.
    const next = await Promise.race([
      app.inject({ method: "POST", url: "/v1/large", headers: { "x-account": "slow" }, payload: { name: "next" } }).then((answer) => answer.statusCode),
      new Promise((resolve) => setTimeout(() => resolve("still waiting"), 1_000)),
    ]);
    expect(times).toBe(2);
    expect(next).toBe(200);
  });
});

describe("the server's time limits", () => {
  it("are set on the real server", async () => {
    const app = realApp();
    await app.ready();

    expect(app.server.requestTimeout).toBe(serverLimits.requestTimeout);
    expect(app.server.timeout).toBe(serverLimits.connectionTimeout);
    expect(app.server.keepAliveTimeout).toBe(serverLimits.keepAliveTimeout);
    // Node checks a body against requestTimeout only once headersTimeout has
    // passed too, so the one for the headers may not be the longer one.
    expect(app.server.headersTimeout).toBe(serverLimits.http.headersTimeout);
    expect(app.server.headersTimeout).toBeLessThanOrEqual(app.server.requestTimeout);
    // A request must arrive whole within a minute: a 15 MiB import then needs
    // some 2.1 Mbit/s. Without a limit, a body sent one byte at a time held
    // its connection, and what it had sent, for as long as the sender liked.
    expect(serverLimits.requestTimeout).toBe(60_000);
    expect(serverLimits.connectionTimeout).toBeGreaterThan(serverLimits.requestTimeout);
  });

  it("answer a body that does not arrive in time with 408 and a code, on the socket", async () => {
    const app = realApp();
    await app.listen({ port: 0, host: "127.0.0.1" });
    // Shorter than in the server, so that the test does not wait a minute.
    app.server.headersTimeout = 200;
    app.server.requestTimeout = 200;
    const { port } = app.server.address() as AddressInfo;

    const answer = await new Promise<string>((resolve, reject) => {
      const socket = connect(port, "127.0.0.1", () =>
        socket.write(`PUT /v1/me HTTP/1.1\r\nHost: x\r\nOrigin: ${origin}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"th`),
      );
      let received = "";
      socket.on("data", (chunk) => (received += chunk.toString()));
      socket.on("close", () => resolve(received));
      socket.on("error", reject);
    });
    const [head = "", body = ""] = answer.split("\r\n\r\n");

    expect(head).toMatch(/^HTTP\/1\.1 408 /);
    expect(JSON.parse(body)).toEqual({ code: "bad_request" });
    expect(head.toLowerCase()).toContain("cache-control: no-store");
  }, 20_000);

  // A sender that keeps its side of the connection open, and keeps sending,
  // after its import ran out of time: the server closes the connection
  // whole, so that the import's turn goes to the next one. An import of the
  // real app asks for the session before it waits, so here the account comes
  // from a header, with the server's own limits and early answers.
  it("free the import's turn when its sender keeps sending past its time", async () => {
    const app = fastify({ loggerInstance: quiet(), ...serverLimits, ...earlyErrors({}) });
    opened.push(app);
    useErrorFormat(app);
    limitBodies(app, accountByHeader);
    addRoute(
      app,
      {
        method: "post",
        path: "/v1/import",
        operationId: "postImport",
        access: "profile",
        body: z.object({ file: z.unknown() }),
        response: z.object({}),
        bodyLimit: importBodyLimit,
      },
      () => Promise.resolve({}),
    );
    await app.listen({ port: 0, host: "127.0.0.1" });
    app.server.headersTimeout = 200;
    app.server.requestTimeout = 200;
    const { port } = app.server.address() as AddressInfo;

    const stubborn = connect({ port, host: "127.0.0.1", allowHalfOpen: true }, () =>
      stubborn.write(`POST /v1/import HTTP/1.1\r\nHost: x\r\nX-Account: stubborn\r\nContent-Type: application/json\r\nContent-Length: 100000\r\n\r\n{"f`),
    );
    stubborn.on("error", () => undefined);
    const trickle = setInterval(() => stubborn.writable && stubborn.write(" "), 100);
    // Long enough for its request to reach the server and take the turn.
    await new Promise((resolve) => setTimeout(resolve, 300));
    try {
      // Waits for the turn of the stubborn sender, then is refused for its type.
      const next = await app.inject({
        method: "POST",
        url: "/v1/import",
        headers: { "content-type": "application/xml", "x-account": "next" },
        payload: "<file/>",
      });

      expect(next.statusCode).toBe(415);
    } finally {
      clearInterval(trickle);
      stubborn.destroy();
    }
  }, 20_000);
});

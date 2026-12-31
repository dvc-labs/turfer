// Every call the server makes to another service says who it is, with the
// User-Agent turferdvc, and gives up after a while. Libraries such as Better
// Auth call fetch themselves, so the server wraps the fetch of the process.
import { describe, expect, it } from "vitest";
import { setTimeout as sleep } from "node:timers/promises";
import { bounded } from "../apps/server/src/http/bounded.ts";
import { createOutgoingFetch, installOutgoingFetch, outgoingBounds, userAgent, watchOutgoing } from "../apps/server/src/http/outgoing.ts";

// A service that never answers, and lets go when the request is stopped.
function hangingService(reason?: string): typeof fetch {
  return (input, init) => {
    const { signal } = new Request(input, init);
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(reason ? new Error(reason) : (signal.reason as Error)));
    });
  };
}

// A stand-in for the network that remembers what it was asked.
function recorder(answer: () => Promise<Response> = () => Promise.resolve(new Response("ok"))) {
  const seen: Request[] = [];
  const base: typeof fetch = (input, init) => {
    seen.push(new Request(input, init));
    return answer();
  };
  return { base, seen };
}

describe("the outgoing fetch", () => {
  it("names Turfer as turferdvc", async () => {
    const { base, seen } = recorder();

    await createOutgoingFetch(base)("https://service.invalid/token", { method: "POST", body: "a=1" });

    expect(userAgent).toBe("turferdvc");
    expect(seen[0]?.headers.get("user-agent")).toBe("turferdvc");
    expect(seen[0]?.method).toBe("POST");
    expect(await seen[0]?.text()).toBe("a=1");
  });

  it("puts its own name over any other, also on a Request", async () => {
    const { base, seen } = recorder();
    const outgoing = createOutgoingFetch(base);

    await outgoing("https://service.invalid/a", { headers: { "User-Agent": "other", accept: "application/json" } });
    await outgoing(new Request("https://service.invalid/b", { headers: { "user-agent": "other" } }));

    expect(seen.map((request) => request.headers.get("user-agent"))).toEqual(["turferdvc", "turferdvc"]);
    expect(seen[0]?.headers.get("accept")).toBe("application/json");
  });

  it("gives up on a service that does not answer", async () => {
    await expect(createOutgoingFetch(hangingService(), { timeoutMs: 20 })("https://service.invalid/slow")).rejects.toThrow(
      /timed? ?out|aborted/i,
    );
  });

  it("still stops when the caller stops first", async () => {
    const caller = new AbortController();

    const call = createOutgoingFetch(hangingService("stopped by the caller"), { timeoutMs: 60_000 })("https://service.invalid/slow", {
      signal: caller.signal,
    });
    // Once the call is out, the service hears the caller stop.
    await sleep(5);
    caller.abort();

    await expect(call).rejects.toThrow("stopped by the caller");
  });

  it("goes no further when the caller stops before it got its place", async () => {
    const { base, seen } = recorder();
    const caller = new AbortController();

    const call = createOutgoingFetch(base)("https://service.invalid/never", { signal: caller.signal });
    caller.abort();

    await expect(call).rejects.toThrow(/abort/i);
    expect(seen).toEqual([]);
  });

  it("is installed once for the whole process, however often it is asked", async () => {
    const { base, seen } = recorder();
    const process = { fetch: base };

    installOutgoingFetch(process);
    installOutgoingFetch(process);
    await process.fetch("https://service.invalid/");

    expect(process.fetch).not.toBe(base);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers.get("user-agent")).toBe("turferdvc");
  });
});

// A call out that a visitor without a session can set off, such as the
// check of a password against known breaches (step 4.1), is bounded: a few
// at once behind a short queue, and a time limit that the part of the
// server that asks may shorten. That part also hears whether a call failed,
// so that it can answer with a code of its own.
describe("the bounds on calls out", () => {
  it("lets a fixed number out at once, and refuses the next ones that find no place", async () => {
    expect(outgoingBounds).toEqual({ atOnce: 8, waiting: 16, waitMs: 2_000 });
    // A service that never answers, and lets go once the request is stopped,
    // also one stopped before it got its place.
    const silent: typeof fetch = (input, init) => {
      const { signal } = new Request(input, init);
      return new Promise<Response>((_resolve, reject) => {
        if (signal.aborted) reject(signal.reason as Error);
        signal.addEventListener("abort", () => reject(signal.reason as Error));
      });
    };
    const outgoing = createOutgoingFetch(silent, { bounds: { atOnce: 2, waiting: 1, waitMs: 1_000 } });
    const caller = new AbortController();
    const calls = [1, 2, 3].map(() => outgoing("https://service.invalid/slow", { signal: caller.signal }).catch(() => "stopped"));

    await expect(outgoing("https://service.invalid/one-too-many")).rejects.toThrow(/busy/i);
    caller.abort();
    await Promise.all(calls);
  });

  // A call that waits for its place leaves the queue as soon as its caller
  // stops or its time is up, not when the queue gives up on it (CodeRabbit
  // on turfer#114).
  it("gives up its waiting place when the caller stops while it waits", async () => {
    const outgoing = createOutgoingFetch(hangingService(), { timeoutMs: 60_000, bounds: { atOnce: 1, waiting: 1, waitMs: 1_000 } });
    const first = new AbortController();
    const held = outgoing("https://service.invalid/slow", { signal: first.signal }).catch(() => "stopped");
    const caller = new AbortController();
    const waiting = outgoing("https://service.invalid/slow", { signal: caller.signal });
    await sleep(5);
    const stopped = performance.now();

    caller.abort();

    await expect(waiting).rejects.toThrow(/abort/i);
    expect(performance.now() - stopped).toBeLessThan(50);
    // Its waiting place is free again: the next one gets in line, and stops
    // with its caller, not refused at once as Busy (review of the repair).
    const next = outgoing("https://service.invalid/slow", { signal: first.signal }).catch((error: unknown) => (error instanceof Error ? error.name : "?"));
    await sleep(5);
    first.abort();
    expect(await Promise.all([held, next])).toEqual(["stopped", "AbortError"]);
  });

  it("gives up while it waits once its time is up, and tells that part", async () => {
    const outgoing = createOutgoingFetch(hangingService(), { timeoutMs: 60_000, bounds: { atOnce: 1, waiting: 1, waitMs: 1_000 } });
    const first = new AbortController();
    const held = outgoing("https://service.invalid/slow", { signal: first.signal }).catch(() => "stopped");
    await sleep(5);
    const started = performance.now();

    const { value, failed } = await watchOutgoing(30, () => outgoing("https://service.invalid/slow").then(() => "answered", () => "gave up"));

    expect(value).toBe("gave up");
    expect(failed).toBe(true);
    expect(performance.now() - started).toBeLessThan(500);
    first.abort();
    await held;
  });

  it("gives up sooner where a part of the server asks it to, and tells that part", async () => {
    const outgoing = createOutgoingFetch(hangingService(), { timeoutMs: 60_000 });
    const started = performance.now();

    const { value, failed } = await watchOutgoing(30, () => outgoing("https://service.invalid/slow").then(() => "answered", () => "gave up"));

    expect(value).toBe("gave up");
    expect(failed).toBe(true);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("tells that part of an answer that is no success", async () => {
    const { base } = recorder(() => Promise.resolve(new Response("down", { status: 503 })));

    const { failed } = await watchOutgoing(1_000, () => createOutgoingFetch(base)("https://service.invalid/range"));

    expect(failed).toBe(true);
  });

  it("tells nothing failed when every call succeeded, and leaves calls outside it alone", async () => {
    const { base } = recorder();
    const outgoing = createOutgoingFetch(base);

    const { failed } = await watchOutgoing(1_000, async () => {
      await outgoing("https://service.invalid/a");
      await sleep(1);
      return outgoing("https://service.invalid/b");
    });

    expect(failed).toBe(false);
  });

  // The place is held until the body of the answer is read or given up, not
  // only until its headers came: a service that sends its headers and then
  // its body slowly holds a place all that time.
  it("holds its place until the body of the answer is read", async () => {
    let release = () => undefined as void;
    const seen: string[] = [];
    const slowBody: typeof fetch = (input, init) => {
      seen.push(new Request(input, init).url);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          release = () => {
            controller.enqueue(new TextEncoder().encode("done"));
            controller.close();
          };
        },
      });
      return Promise.resolve(new Response(body, { headers: { "content-type": "text/plain" } }));
    };
    const outgoing = createOutgoingFetch(slowBody, { bounds: { atOnce: 1, waiting: 1, waitMs: 2_000 } });

    const first = await outgoing("https://service.invalid/one");
    const second = outgoing("https://service.invalid/two");
    await sleep(20);
    expect(seen).toHaveLength(1);

    release();
    expect(await first.text()).toBe("done");
    await second;
    expect(seen).toHaveLength(2);
  });

  it("tells that part of a body that breaks off after its headers", async () => {
    const breaking: typeof fetch = () =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("half"));
              setTimeout(() => controller.error(new Error("connection lost")), 5);
            },
          }),
          { headers: { "content-type": "text/plain" } },
        ),
      );

    const { value, failed } = await watchOutgoing(1_000, () =>
      createOutgoingFetch(breaking)("https://service.invalid/range").then((response) => response.text().then(() => "read", () => "broke")),
    );

    expect(value).toBe("broke");
    expect(failed).toBe(true);
  });

  // A part of the server that a visitor without a session can set off, such
  // as the check of breaches, gets a budget of its own: filled, it takes no
  // place of the other calls out, such as those of sign-in with Google.
  it("keeps the places of other calls when a part of the server brings its own budget", async () => {
    const { base: answering, seen } = recorder();
    const silentOrAnswer: typeof fetch = (input, init) => {
      const request = new Request(input, init);
      if (request.url.endsWith("/range")) return new Promise<Response>(() => undefined);
      return answering(input, init);
    };
    const outgoing = createOutgoingFetch(silentOrAnswer, { bounds: { atOnce: 1, waiting: 0, waitMs: 1_000 } });
    const own = bounded({ atOnce: 1, waiting: 0, waitMs: 1_000 });

    void watchOutgoing(1_000, () => outgoing("https://service.invalid/range"), own).catch(() => undefined);
    await sleep(5);
    await expect(watchOutgoing(1_000, () => outgoing("https://service.invalid/range"), own)).rejects.toThrow(/busy/i);
    await outgoing("https://service.invalid/token");

    expect(seen.map((request) => new URL(request.url).pathname)).toEqual(["/token"]);
  });
});


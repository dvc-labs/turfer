// Every call the server makes to another service says who it is, with the
// User-Agent turferdvc, and gives up after a while. Libraries such as Better
// Auth call fetch themselves, so the server wraps the fetch of the process.
import { describe, expect, it } from "vitest";
import { createOutgoingFetch, installOutgoingFetch, userAgent } from "../apps/server/src/http/outgoing.ts";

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
    caller.abort();

    await expect(call).rejects.toThrow("stopped by the caller");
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

// The one way the server calls another service. Every call carries the
// User-Agent turferdvc, so the other side knows who asks, and gives up after
// a time-out, so a silent service cannot hold a request of a visitor.
//
// Better Auth calls fetch itself and lets no one set its headers, so the
// server installs this fetch for the whole process at its start. Later steps
// add what they need here (such as trying again), not a second client.

export const userAgent = "turferdvc";

const defaultTimeoutMs = 10_000;

export function createOutgoingFetch(base: typeof fetch, { timeoutMs = defaultTimeoutMs } = {}): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    const headers = new Headers(request.headers);
    headers.set("user-agent", userAgent);
    const timeout = AbortSignal.timeout(timeoutMs);
    return base(new Request(request, { headers, signal: AbortSignal.any([request.signal, timeout]) }));
  };
}

const installed = Symbol("turfer outgoing fetch");

// Wraps the fetch of the process (globalThis) once.
export function installOutgoingFetch(target: { fetch: typeof fetch } = globalThis): void {
  if (installed in target.fetch) return;
  const outgoing = createOutgoingFetch(target.fetch.bind(target));
  Object.defineProperty(outgoing, installed, { value: true });
  target.fetch = outgoing;
}

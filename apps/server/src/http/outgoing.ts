// The one way the server calls another service. Every call carries the
// User-Agent turferdvc, so the other side knows who asks, and gives up after
// a time-out, so a silent service cannot hold a request of a visitor.
//
// Better Auth calls fetch itself and lets no one set its headers, so the
// server installs this fetch for the whole process at its start. Later steps
// add what they need here (such as trying again), not a second client.
//
// Some calls out can be set off by a visitor without a session, such as the
// check of a new password against known breaches (step 4.1). So only a few
// run at once, behind a short queue; one that finds no place fails at once.
// A part of the server can also shorten the time-out for its own calls and
// hear whether one of them failed (watchOutgoing): registration does, to
// answer password_check_unavailable instead of a fault of the server.
import { AsyncLocalStorage } from "node:async_hooks";
import { type Bounds, bounded } from "./bounded.ts";

export const userAgent = "turferdvc";

const defaultTimeoutMs = 10_000;

// Enough for Google and the check of breaches at Turfer's size; a wave of
// visitors waits briefly or is refused, and never piles up connections.
export const outgoingBounds: Bounds = { atOnce: 8, waiting: 16, waitMs: 2_000 };

interface Watch {
  timeoutMs: number;
  failed: boolean;
}
const watched = new AsyncLocalStorage<Watch>();

// Runs a task whose calls out give up after timeoutMs, and says whether any
// of them failed: no answer, or an answer that is no success.
export async function watchOutgoing<T>(timeoutMs: number, task: () => Promise<T>): Promise<{ value: T; failed: boolean }> {
  const watch: Watch = { timeoutMs, failed: false };
  const value = await watched.run(watch, task);
  return { value, failed: watch.failed };
}

export function createOutgoingFetch(base: typeof fetch, { timeoutMs = defaultTimeoutMs, bounds = outgoingBounds } = {}): typeof fetch {
  const limit = bounded(bounds);
  return async (input, init) => {
    const watch = watched.getStore();
    const request = new Request(input, init);
    const headers = new Headers(request.headers);
    headers.set("user-agent", userAgent);
    const timeout = AbortSignal.timeout(Math.min(timeoutMs, watch?.timeoutMs ?? timeoutMs));
    try {
      const response = await limit.run(() => base(new Request(request, { headers, signal: AbortSignal.any([request.signal, timeout]) })));
      if (!response.ok && watch) watch.failed = true;
      return response;
    } catch (error) {
      if (watch) watch.failed = true;
      throw error;
    }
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

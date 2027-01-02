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
import { type Bounded, type Bounds, bounded } from "./bounded.ts";

export const userAgent = "turferdvc";

const defaultTimeoutMs = 10_000;

// Enough for Google and the check of breaches at Turfer's size; a wave of
// visitors waits briefly or is refused, and never piles up connections.
export const outgoingBounds: Bounds = { atOnce: 8, waiting: 16, waitMs: 2_000 };

// The check of breaches (the plugin haveIBeenPwned of Better Auth, step 4.1)
// asks /range/ and the first five hex digits of a SHA-1, and counts a
// password as leaked only when a line of the answer names the rest of it.
// So an answer that is no range (an error text, a page of HTML, nothing at
// all) counted as "not leaked", and the account was made (M1 of the second
// external review of turfer#114). Every answer to such a call is read here
// first, whole, and must be what the service sends with Add-Padding: status
// 200, at least 800 lines of 35 hex digits, a colon and a count, and no more
// than 256 KiB. Anything else fails the call, as a service that is down
// does: registration answers password_check_unavailable and keeps nothing.
// The type the service gives is not asked, as the lines prove what it is;
// the library gets plain text, so that it never reads it as anything else.
// The call is known by its path: the address of the service stays in the
// library, out of Turfer's code.
const rangePath = /^\/range\/[0-9A-F]{5}$/i;
// A count as the plugin reads it: a whole number in its plain spelling, no
// larger than JavaScript counts exactly. It throws on any other, which gave
// a 500 instead of password_check_unavailable.
const rangeLine = /^[0-9A-F]{35}:(0|[1-9][0-9]*)$/i;
const isRangeLine = (line: string) => Number.isSafeInteger(Number(rangeLine.exec(line)?.[1]));
export const rangeLimits = { lines: 800, bytes: 256 * 1024 };

class NoRange extends Error {
  constructor(what: string) {
    super(`The check of breaches gave an answer that is no range: ${what}`);
    this.name = "NoRange";
  }
}

// The text of a range, read whole, or a NoRange.
async function rangeText(response: Response): Promise<string> {
  if (response.status !== 200 || response.body === null) {
    await response.body?.cancel();
    throw new NoRange(`status ${String(response.status)}${response.body === null ? " without a body" : ""}`);
  }
  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > rangeLimits.bytes) {
      await reader.cancel();
      throw new NoRange(`more than ${String(rangeLimits.bytes)} bytes`);
    }
    chunks.push(chunk.value);
  }
  // Bytes that are no text become U+FFFD, which no line of a range holds.
  const text = new TextDecoder().decode(Buffer.concat(chunks));
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  if (lines.length < rangeLimits.lines) throw new NoRange(`${String(lines.length)} lines`);
  if (!lines.every(isRangeLine)) throw new NoRange("a line that is no suffix and count");
  return text;
}

interface Watch {
  timeoutMs: number;
  failed: boolean;
  limit: Bounded | undefined;
}
const watched = new AsyncLocalStorage<Watch>();

// Runs a task whose calls out give up after timeoutMs, and says whether any
// of them failed: no answer, or an answer that is no success. With a limit
// of its own, its calls take their places there and none of the places of
// the other calls out: a part of the server that a visitor without a
// session can set off, such as the check of breaches, then never crowds out
// sign-in with Google.
export async function watchOutgoing<T>(timeoutMs: number, task: () => Promise<T>, limit?: Bounded): Promise<{ value: T; failed: boolean }> {
  const watch: Watch = { timeoutMs, failed: false, limit };
  const value = await watched.run(watch, task);
  return { value, failed: watch.failed };
}

// A call holds its place until its answer is read whole, given up, or its
// time is up: the body comes after the headers, and a service that sends it
// slowly would otherwise let more calls out than the bounds allow. A body
// that breaks off counts as a failed call too.
export function createOutgoingFetch(base: typeof fetch, { timeoutMs = defaultTimeoutMs, bounds = outgoingBounds } = {}): typeof fetch {
  const limit = bounded(bounds);
  return async (input, init) => {
    const watch = watched.getStore();
    const failed = () => {
      if (watch) watch.failed = true;
    };
    const request = new Request(input, init);
    const headers = new Headers(request.headers);
    headers.set("user-agent", userAgent);
    const timeout = AbortSignal.timeout(Math.min(timeoutMs, watch?.timeoutMs ?? timeoutMs));
    const signal = AbortSignal.any([request.signal, timeout]);
    let leave: () => void;
    try {
      // A call stopped, or out of time, while it waits for its place leaves
      // the queue at once, and its waiting place goes to the next one.
      leave = await (watch?.limit ?? limit).enter(signal);
    } catch (error) {
      failed();
      throw error;
    }
    timeout.addEventListener("abort", leave, { once: true });
    let response: Response;
    try {
      // Stopped just as it got its place: it frees it and goes no further.
      signal.throwIfAborted();
      response = await base(new Request(request, { headers, signal }));
    } catch (error) {
      leave();
      failed();
      throw error;
    }
    // An answer of the check of breaches is read whole here, and only a
    // range goes on (above).
    if (rangePath.test(new URL(request.url).pathname)) {
      try {
        const text = await rangeText(response);
        return new Response(text, { status: 200, statusText: response.statusText, headers: { "content-type": "text/plain; charset=utf-8" } });
      } catch (error) {
        failed();
        throw error;
      } finally {
        leave();
      }
    }
    if (!response.ok) failed();
    if (response.body === null) {
      leave();
      return response;
    }
    const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const chunk = await reader.read();
          if (chunk.done) {
            leave();
            controller.close();
          } else controller.enqueue(chunk.value);
        } catch (error) {
          leave();
          failed();
          controller.error(error);
        }
      },
      cancel(reason) {
        leave();
        return reader.cancel(reason);
      },
    });
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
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

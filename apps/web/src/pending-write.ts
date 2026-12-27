// The log of the writes of one save over its tries (api/client.md, part 11):
// which write was on its way when a try failed, and whether it is known that
// it came through. An answer can get lost after the server wrote (rule 1),
// so a write without an answer is "not sure", never "not kept" (rule 7), and
// the next try reads first: only what the server has can tell. The screen
// then looks the write up in what was read, and builds on that row only when
// it holds what was sent; otherwise the write never arrived, and what another
// device wrote meanwhile stays a conflict.
//
// When that read fails while a write is still not known, the try sends
// nothing, and fails with the reason of the read: a session that is gone
// stays gone, a newer build stays newer. Thrown away, every try said "check
// your connection" and never led back to sign-in (step 0 of 3.9b).
import { ApiFailure, type FailureCode, failureOf } from "./api.ts";
import { type Outcome, outcomeOf } from "./outcome.ts";

// What became of a try that failed.
export interface Failed<W> {
  code: FailureCode;
  outcome: Exclude<Outcome, "kept">;
  // The write the try failed on: the one on its way, or, when the read before
  // the try failed, the one of an earlier try that is still not known. Null
  // when the try failed before it sent anything.
  about: W | null;
  // Whether it is not known that this write came through.
  unsure: boolean;
}

// What a next try learnt before it writes: the write of an earlier try whose
// answer never came, to look up in what was read; or that nothing was read,
// and why, when no such write needed the read.
export type BeforeTry<W> = { read: true; unknown: W | null } | { read: false; failed: FailureCode | null };

export interface PendingWrite<W> {
  // Whether a try of this save failed: the next one reads first.
  failedBefore: () => boolean;
  // One write of a try, the one on its way until its answer comes. The
  // writes a lost answer cannot harm, such as a line made with the id the
  // form keeps, need not go through here.
  send: <T>(write: W, request: () => Promise<T>) => Promise<T>;
  // Before every try: once a try failed, reads what the server has (load).
  // Throws, with the reason of the read, when the read fails while a write is
  // still not known.
  readFirst: (load: () => Promise<unknown>) => Promise<BeforeTry<W>>;
  // The try failed with this error: what it failed on, and what became of it.
  failed: (error: unknown) => Failed<W>;
}

export function pendingWrite<W>(): PendingWrite<W> {
  let onItsWay: W | null = null;
  let unknown: W | null = null;
  let failedBefore = false;
  return {
    failedBefore: () => failedBefore,
    async send(write, request) {
      onItsWay = write;
      const answer = await request();
      onItsWay = null;
      return answer;
    },
    async readFirst(load) {
      if (!failedBefore) return { read: false, failed: null };
      const failed = await load().then(
        (): FailureCode | null => null,
        (error: unknown) => failureOf(error),
      );
      if (failed === null) {
        const was = unknown;
        unknown = null;
        return { read: true, unknown: was };
      }
      if (unknown !== null) throw new ApiFailure(failed);
      return { read: false, failed };
    },
    failed(error) {
      failedBefore = true;
      const code = failureOf(error);
      const outcome = outcomeOf(code);
      // No answer says nothing about the write on its way: the server may
      // have kept it. A refusal wrote nothing.
      if (outcome === "unsure" || outcome === "updated") unknown = onItsWay ?? unknown;
      const about = outcome === "unsure" || outcome === "updated" ? unknown : (onItsWay ?? unknown);
      onItsWay = null;
      return { code, outcome, about, unsure: about !== null && about === unknown };
    },
  };
}

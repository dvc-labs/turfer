// The log of the writes of one save over its tries (api/client.md, part 11):
// which write was on its way when a try failed, whether it is known that it
// came through, and what the next try must read first. The forms and the
// lists keep it the same way; each rule has a test here.
import { describe, expect, it } from "vitest";
import { ApiFailure, type FailureCode, failureOf } from "../../apps/web/src/api.ts";
import { pendingWrite } from "../../apps/web/src/pending-write.ts";

type Write = { what: string };
const route: Write = { what: "route" };
const segment: Write = { what: "segment" };

const fails = (code: FailureCode) => () => Promise.reject(new ApiFailure(code));
const goes = () => Promise.resolve("answer");
const thrown = async (work: Promise<unknown>) => work.then(() => null, (error: unknown) => error);

describe("the log of a pending write", () => {
  it("reads nothing before the first try", async () => {
    const log = pendingWrite<Write>();
    let reads = 0;

    expect(log.failedBefore()).toBe(false);
    expect(await log.readFirst(() => Promise.resolve(++reads))).toEqual({ read: false, failed: null });
    expect(reads).toBe(0);
  });

  // An answer can get lost after the server wrote (rule 1): the write is not
  // known, not "not kept", until a read can look it up (rule 7).
  it.each(["unreachable", "internal_error", "outdated"] satisfies FailureCode[])(
    "keeps a write whose answer never came unknown (%s), and hands it to the next try once it read",
    async (code) => {
      const log = pendingWrite<Write>();
      await log.send(route, goes);
      const error = await thrown(log.send(segment, fails(code)));

      expect(log.failed(error)).toEqual({ code, outcome: code === "outdated" ? "updated" : "unsure", about: segment, unsure: true });
      expect(log.failedBefore()).toBe(true);
      expect(await log.readFirst(goes)).toEqual({ read: true, unknown: segment });
      // Handed over once: what was read says what became of it.
      expect(await log.readFirst(goes)).toEqual({ read: true, unknown: null });
    },
  );

  // A refusal wrote nothing: there is nothing to look up, and a conflict
  // stays a conflict on the next try.
  it.each(["version_conflict", "unauthenticated", "ride_day_full", "validation_failed"] satisfies FailureCode[])(
    "knows that a refused write (%s) wrote nothing",
    async (code) => {
      const log = pendingWrite<Write>();
      const error = await thrown(log.send(route, fails(code)));

      expect(log.failed(error)).toMatchObject({ code, about: route, unsure: false });
      expect(await log.readFirst(goes)).toEqual({ read: true, unknown: null });
    },
  );

  // Whether a write without an answer came through, only what the server has
  // can tell: without a read the try sends nothing. And what the read failed
  // on is what the screen says: a session that is gone stays gone, a newer
  // build stays newer. Thrown away, every try said "check your connection"
  // (step 0 of 3.9b).
  it.each([
    ["unreachable", "unsure"],
    ["internal_error", "unsure"],
    ["unauthenticated", "signedOut"],
    ["outdated", "updated"],
  ] satisfies [FailureCode, string][])(
    "sends nothing while a read that fails with %s cannot look up a write without an answer, and keeps that reason",
    async (code, outcome) => {
      const log = pendingWrite<Write>();
      log.failed(await thrown(log.send(route, fails("unreachable"))));

      const error = await thrown(log.readFirst(fails(code)));

      expect(failureOf(error)).toBe(code);
      expect(log.failed(error)).toEqual({ code, outcome, about: route, unsure: true });
      // Still not known, for the read of the try after.
      expect(await log.readFirst(goes)).toEqual({ read: true, unknown: route });
    },
  );

  // Nothing is unknown, so nothing needs the read: the same write sent again
  // with the same id gets the same answer (rule 1).
  it("lets a try go on when its read fails while nothing is unknown, and says why it read nothing", async () => {
    const log = pendingWrite<Write>();
    log.failed(await thrown(log.send(route, fails("version_conflict"))));

    expect(await log.readFirst(fails("unauthenticated"))).toEqual({ read: false, failed: "unauthenticated" });
  });

  // The failure is about the write on its way, never about one that came
  // through before it in the same try.
  it("says which write a try failed on", async () => {
    const log = pendingWrite<Write>();
    await log.send(route, goes);
    const error = await thrown(log.send(segment, fails("segment_limit_reached")));

    expect(log.failed(error)).toEqual({ code: "segment_limit_reached", outcome: "refusedForNow", about: segment, unsure: false });
  });

  it("says a try failed on nothing it sent when it failed before any write", () => {
    const log = pendingWrite<Write>();

    expect(log.failed(new ApiFailure("unauthenticated"))).toEqual({ code: "unauthenticated", outcome: "signedOut", about: null, unsure: false });
  });

  // An error that is no answer of the client, such as a fault in the screen,
  // is a fault of the server to the Turfer: not known whether it came
  // through.
  it("takes an error that is no answer of the API as one without an answer", async () => {
    const log = pendingWrite<Write>();
    const error = await thrown(log.send(route, () => Promise.reject(new Error("broken"))));

    expect(log.failed(error)).toEqual({ code: "internal_error", outcome: "unsure", about: route, unsure: true });
  });

  it("gives the answer of a write that came through", async () => {
    const log = pendingWrite<Write>();

    expect(await log.send(route, goes)).toBe("answer");
    expect(log.failed(new ApiFailure("version_conflict"))).toMatchObject({ about: null, unsure: false });
  });
});

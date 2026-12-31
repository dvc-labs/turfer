// What became of a write, by the code of its answer: one table for every
// screen that writes (api/client.md, part 11). Each row here is a rule: a
// screen that says something else about the same answer breaks it.
import { errorCodes } from "@turfer/core";
import { describe, expect, it } from "vitest";
import type { FailureCode } from "../../apps/web/src/api.ts";
import { type Outcome, mayGoThrough, outcomeOf } from "../../apps/web/src/outcome.ts";

describe("what became of a write", () => {
  // Every code the API knows and the three of the client itself, each once.
  const table: [FailureCode, Outcome][] = [
    // No answer, or an answer that is none of the API, such as the page of a
    // proxy: the server may have written (rule 7).
    ["unreachable", "unsure"],
    ["internal_error", "unsure"],
    // The server runs a newer build: it answered, so the write went through,
    // and this page cannot read the answer (part 6).
    ["outdated", "updated"],
    // Sign-in, never "not kept" or "not reachable" (rule 6).
    ["unauthenticated", "signedOut"],
    // Another device was first: nothing was written, and the same write on
    // the same version stays refused however often it is sent.
    ["version_conflict", "conflict"],
    ["not_found", "conflict"],
    ["in_use", "conflict"],
    ["stop_name_taken", "conflict"],
    // Nothing was written, and the same write may go through once there is
    // room again: a day with room, an hour that is free, a limit not reached.
    ["ride_day_full", "refusedForNow"],
    ["ride_departure_taken", "refusedForNow"],
    ["line_limit_reached", "refusedForNow"],
    ["stop_limit_reached", "refusedForNow"],
    ["route_limit_reached", "refusedForNow"],
    ["segment_limit_reached", "refusedForNow"],
    // Nothing was written, and the same write stays refused.
    ["reference_not_found", "refused"],
    ["ride_before_first_day", "refused"],
    ["ride_in_future", "refused"],
    ["route_stop_twice", "refused"],
    ["route_too_long", "refused"],
    ["validation_failed", "refused"],
    ["bad_request", "refused"],
    ["forbidden", "refused"],
    ["origin_not_allowed", "refused"],
    ["payload_too_large", "refused"],
    ["unsupported_media_type", "refused"],
    ["import_file_invalid", "refused"],
    ["import_version_unsupported", "refused"],
    // No room now for an import: the same one may go through in a minute.
    ["server_busy", "refusedForNow"],
    // A new password that may never be set, and a check of breaches that
    // did not answer.
    ["password_too_short", "refused"],
    ["password_too_long", "refused"],
    ["password_breached", "refused"],
    ["password_check_unavailable", "refusedForNow"],
  ];

  it.each(table)("calls an answer with %s %s", (code, outcome) => {
    expect(outcomeOf(code)).toBe(outcome);
  });

  // A new code of the API fails the typecheck of outcome.ts until someone
  // says what it means; this says the table above misses none either.
  it("knows every code of the API, and those of the client", () => {
    expect(table.map(([code]) => code).sort()).toEqual([...errorCodes, "unreachable", "outdated"].sort());
  });

  // Offering the same write again where it can never go through is a lie:
  // the Turfer tries and tries (rule 9). Where it may, it is the only way
  // back to what the write was about, such as the note of a wiped ride.
  it.each([
    ["unsure", true],
    ["refusedForNow", true],
    ["kept", false],
    ["updated", false],
    ["signedOut", false],
    ["conflict", false],
    ["refused", false],
  ] satisfies [Outcome, boolean][])("offers the same write again after %s: %s", (outcome, again) => {
    expect(mayGoThrough(outcome)).toBe(again);
  });
});

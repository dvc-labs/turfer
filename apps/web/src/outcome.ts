// What became of a write, by the code of its answer: one table for every
// screen that writes (api/client.md, part 11). Each screen used to decide
// this by itself, in slightly different ways, and two screens said different
// things about the same answer. A new code of the API makes the typecheck
// fail here until someone says what it means.
import type { FailureCode } from "./api.ts";

export type Outcome =
  // The server kept it.
  | "kept"
  // No answer, or none of the API, such as the page of a proxy: the server
  // may have written. Never "not kept" (rule 7).
  | "unsure"
  // The server runs a newer build than this page: it answered, so the write
  // went through, and this page cannot read the answer (part 6).
  | "updated"
  // Nobody is signed in any more: nothing was written. Sign-in, never "not
  // reachable" (rule 6).
  | "signedOut"
  // Another device was first: nothing was written, and the same write stays
  // refused however often it is sent. What the account holds changed.
  | "conflict"
  // Nothing was written, and the same write stays refused.
  | "refused"
  // Nothing was written, but the same write may go through once there is
  // room again: a day with room, an hour that is free, a limit not reached.
  | "refusedForNow";

const outcomes: Record<FailureCode, Exclude<Outcome, "kept">> = {
  unreachable: "unsure",
  // An answer that is none of the API, or a fault of the server: an answer
  // came, but it says nothing about the write.
  internal_error: "unsure",
  outdated: "updated",
  unauthenticated: "signedOut",
  version_conflict: "conflict",
  // The row is gone, or the address names a stop that is gone.
  not_found: "conflict",
  // A ride or a route took the line or the stop since the screen loaded.
  in_use: "conflict",
  // Another stop has the name since.
  stop_name_taken: "conflict",
  ride_day_full: "refusedForNow",
  ride_departure_taken: "refusedForNow",
  line_limit_reached: "refusedForNow",
  stop_limit_reached: "refusedForNow",
  route_limit_reached: "refusedForNow",
  segment_limit_reached: "refusedForNow",
  // The server reads one import at a time, and an account has one place in
  // its queue: the same import may go through in a minute.
  server_busy: "refusedForNow",
  // A ride or a route comes back only on a live line and live stops: the
  // same write stays refused until those come back themselves.
  reference_not_found: "refused",
  ride_before_first_day: "refused",
  ride_in_future: "refused",
  route_stop_twice: "refused",
  route_too_long: "refused",
  // A fault of the client: a form checks its fields before it sends.
  validation_failed: "refused",
  bad_request: "refused",
  forbidden: "refused",
  origin_not_allowed: "refused",
  payload_too_large: "refused",
  unsupported_media_type: "refused",
  import_file_invalid: "refused",
  import_version_unsupported: "refused",
  // A new password that may never be set: the same one stays refused.
  password_too_short: "refused",
  password_too_long: "refused",
  password_breached: "refused",
  // The check of breaches did not answer: the same password may go through
  // once it does.
  password_check_unavailable: "refusedForNow",
};

export const outcomeOf = (code: FailureCode): Exclude<Outcome, "kept"> => outcomes[code];

// Whether the same write, sent again as it is, may still go through. Only
// then does a message offer it again: where it can never go through, the
// offer is a lie (rule 9).
export const mayGoThrough = (outcome: Outcome): boolean => outcome === "unsure" || outcome === "refusedForNow";

// Every error of the API is one body with a code, never a sentence: the web
// and the app translate the code.
import { z } from "zod";

export const errorCodes = [
  "bad_request",
  "unauthenticated",
  "forbidden",
  "origin_not_allowed",
  "not_found",
  "validation_failed",
  "reference_not_found",
  "version_conflict",
  // The rules for rides, each with a code of its own, so that a form can
  // say which one was broken.
  "ride_before_first_day",
  "ride_in_future",
  "ride_departure_taken",
  "ride_day_full",
  "payload_too_large",
  "unsupported_media_type",
  "internal_error",
] as const;
export const ErrorCode = z.enum(errorCodes);
export type ErrorCode = z.infer<typeof ErrorCode>;

const code = z.string().regex(/^[a-z]+(_[a-z]+)*$/);

// Which input broke which rule, such as the body's service_date and
// invalid_format. The rule is zod's issue code.
export const FieldIssue = z.strictObject({
  in: z.enum(["params", "query", "body"]),
  path: z.string(),
  issue: code,
});
export type FieldIssue = z.infer<typeof FieldIssue>;

// A rule of Turfer that a schema checks itself, such as the first day for
// rides. Its issue carries the error code, so the server answers with that
// code instead of validation_failed, and a form shows a message for that very
// rule. Use it as the second argument of refine.
export const ruleCodes = ["ride_before_first_day"] as const satisfies readonly ErrorCode[];
export type RuleCode = (typeof ruleCodes)[number];

export const rule = (code: RuleCode) => ({ params: { rule: code } });

// The rule an issue of zod names, if any.
export function ruleOf(issue: z.core.$ZodIssue): RuleCode | undefined {
  if (issue.code !== "custom") return undefined;
  const named: unknown = issue.params?.["rule"];
  return ruleCodes.find((code) => code === named);
}

export const ApiErrorBody = z.strictObject({
  code: ErrorCode,
  fields: z.array(FieldIssue).optional(),
});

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

export const ApiErrorBody = z.strictObject({
  code: ErrorCode,
  fields: z.array(FieldIssue).optional(),
});

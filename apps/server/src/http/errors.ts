// One error format for every answer: a status and a body with a code, never
// a sentence. What went wrong inside the server stays in the log.
import type { ErrorCode, FieldIssue } from "@turfer/core";
import type { FastifyBaseLogger, FastifyError } from "fastify";
import type { AnyApp } from "./routes.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly fields: FieldIssue[] | undefined;

  constructor(status: number, code: ErrorCode, fields?: FieldIssue[]) {
    super(code);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

// Fastify's own errors about a request, such as a body that is not JSON.
const requestErrors: Partial<Record<number, ErrorCode>> = {
  413: "payload_too_large",
  415: "unsupported_media_type",
};

function bodyOf(error: ApiError) {
  return error.fields ? { code: error.code, fields: error.fields } : { code: error.code };
}

export function useErrorFormat<L extends FastifyBaseLogger>(app: AnyApp<L>): void {
  app.setNotFoundHandler(async (_request, reply) => reply.code(404).send({ code: "not_found" }));

  app.setErrorHandler<FastifyError | ApiError>(async (error, request, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.status).send(bodyOf(error));
    }
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ code: requestErrors[status] ?? "bad_request" });
    }
    request.log.error(error);
    return reply.code(500).send({ code: "internal_error" });
  });
}

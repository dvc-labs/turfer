// One error format for every answer: a status and a body with a code, never
// a sentence. What went wrong inside the server stays in the log.
import type { ErrorCode, FieldIssue } from "@turfer/core";
import type { FastifyBaseLogger, FastifyError, FastifyReply, FastifyRequest } from "fastify";
import type { Socket } from "node:net";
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

// What Node answers on the socket to a request it cannot parse, before
// Fastify has a request at all, or to one that did not arrive in time: the
// same code, and the two headers that matter for an answer without a page.
// Then the connection closes whole. Ending only the server's side left it
// open to a sender that kept sending, and with it the request and the turn
// of an import (http/limits.ts).
function refuseOnSocket(error: NodeJS.ErrnoException, socket: Socket) {
  if (error.code === "ECONNRESET" || !socket.writable) {
    socket.destroy();
    return;
  }
  // Headers that are too large, a request that did not arrive within its
  // time (http/limits.ts), or anything else Node cannot read.
  const status =
    error.code === "HPE_HEADER_OVERFLOW"
      ? "431 Request Header Fields Too Large"
      : error.code === "ERR_HTTP_REQUEST_TIMEOUT"
        ? "408 Request Timeout"
        : "400 Bad Request";
  const body = JSON.stringify({ code: "bad_request" });
  socket.end(
    [
      `HTTP/1.1 ${status}`,
      "content-type: application/json; charset=utf-8",
      `content-length: ${String(Buffer.byteLength(body))}`,
      "cache-control: no-store",
      "x-content-type-options: nosniff",
      "connection: close",
      "",
      body,
    ].join("\r\n"),
    () => socket.destroy(),
  );
}

// Options for fastify(): the answers Fastify and Node give before a route or
// a hook sees the request. `headers` are the security headers of every answer.
export function earlyErrors(headers: Record<string, string>) {
  return {
    frameworkErrors: (error: FastifyError, _request: FastifyRequest, reply: FastifyReply) =>
      reply
        .code(error.statusCode ?? 400)
        .headers({ ...headers, "cache-control": "no-store" })
        .send({ code: "bad_request" }),
    clientErrorHandler: refuseOnSocket,
  };
}

function bodyOf(error: ApiError) {
  return error.fields ? { code: error.code, fields: error.fields } : { code: error.code };
}

export interface ErrorFormatOptions {
  // The page for an address that has nothing, when it is one for a browser
  // rather than for the API: the web app shows its not-found screen there.
  notFoundPage?: (request: FastifyRequest) => string | undefined;
}

export function useErrorFormat<L extends FastifyBaseLogger>(app: AnyApp<L>, { notFoundPage }: ErrorFormatOptions = {}): void {
  app.setNotFoundHandler(async (request, reply) => {
    const page = notFoundPage?.(request);
    if (page !== undefined) return reply.code(404).type("text/html; charset=utf-8").send(page);
    return reply.code(404).send({ code: "not_found" });
  });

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

// POST /v1/auth/sign-up/email: registration with e-mail and password
// (step 4.1). Turfer checks the request with its own schema, builds the body
// for Better Auth itself, and answers itself:
//
// - Only an address, a password, a language and two plain yeses get through
//   (SignUpRequest in packages/core). The library gets a fixed name, the
//   address in small letters, and nothing a page chose besides: no name,
//   picture or address to go back to.
// - The same answer for every address, known or new, invited or not, and
//   the same time: the answer waits until 600 ms after the request came in.
//   A new password that is too short or too long, or appears in a known
//   breach, gets a code of its own, the same for every address too.
// - A full limit on hashes answers 503 server_busy with Retry-After at once,
//   before any hashing (passwords.ts); a check of breaches that does not
//   answer within 3 seconds, 503 password_check_unavailable, and nothing is
//   set.
// - One line in the log per registration: what became of it, the id of an
//   account that was made, and the network of the visitor, never an address
//   or a password. A full limit writes one line a minute at most.
import { setTimeout as sleep } from "node:timers/promises";
import type { BlockList } from "node:net";
import { type ErrorCode, type FieldIssue, SignUpRequest, type SignUpAnswer, normalAddress } from "@turfer/core";
import type { FastifyReply, FastifyRequest, RouteHandlerMethod } from "fastify";
import type { Pool } from "pg";
import type { Logger } from "pino";
import { clientNetwork } from "../http/client-ip.ts";
import { ApiError } from "../http/errors.ts";
import { watchOutgoing } from "../http/outgoing.ts";
import { checkedBody } from "../http/routes.ts";
import { type Auth, registeredName } from "./auth.ts";
import { type Bounds, Busy, bounded } from "../http/bounded.ts";
import type { BodyLimit } from "../http/limits.ts";
import { type Gate, type RegistrationNote, admissionOf, clearLapsed, registrationNote, settingOf } from "./gate.ts";
import { copyCookies, libraryRequest } from "./routes.ts";

// No answer before this many milliseconds: hashing a password, asking the
// check of breaches and writing an account take less, so a new address and
// a known one take the same time.
export const signUpFloorMs = 600;

// How long the check of breaches may take before registration gives up.
export const passwordCheckTimeoutMs = 3_000;

// The seconds a registration whose check of breaches did not answer is told
// to wait.
export const passwordCheckRetryAfter = 30;

// Registrations have a budget of their own, in front of all they ask of a
// database and of the library, who may register included: the pool of
// sign-in has five connections and that of the app ten, and those who are
// signed in need them too.
// Two at once, as many as hash at once; eight wait, for two seconds at
// most. The next one gets 503 server_busy at once, the same for every
// address (security architecture of CodeRabbit on the first pull request).
export const registrationBounds: Bounds = { atOnce: 2, waiting: 8, waitMs: 2_000 };
export const registrationRetryAfter = 5;

// Every registration holds its request until its answer leaves, and that
// answer waits for the floor also when its work is done, or its body was
// refused, outside the budget above: some 12 KB of memory each. So all
// registrations on their way, from the moment the handler has their body
// until their answer has left, have a bound of their own; past it, 503
// server_busy at once, before the body is checked, so the same for every
// address (security architecture of CodeRabbit on turfer#114, Beslissingen
// 2026-12-31). That leaves room for some 400 registrations a second. A body
// still on its way is bounded as on every route: by its limit below and the
// time a request may take to arrive (limits.ts).
export const answeringBounds: Bounds = { atOnce: 256, waiting: 0, waitMs: 1 };

// A registration is small: an address of at most 254 characters, a password
// of at most 128 (counted in one spelling, so typed decomposed up to some
// 512 code points), a language and two yeses. As a browser writes it
// (JSON.stringify) it stays under 1.5 KiB, and under 3.5 KiB with every
// letter outside ASCII escaped, as some encoders do. Its own limit of 4 KiB
// keeps what a waiting answer holds small; a body padded with spaces, or
// with every letter escaped, may be refused, for every address alike.
export const signUpBodyLimit: BodyLimit = { bytes: 4 * 1024, values: 20 };

// The check of breaches has places of its own for its calls out, so that it
// never crowds out sign-in with Google: one per registration that works.
const passwordCheckBounds: Bounds = { atOnce: registrationBounds.atOnce, waiting: 0, waitMs: 1 };

export interface SignUpSetup {
  handler: Auth["handler"];
  // As turfer_auth: to read the invitations and clear lapsed registrations.
  pool: Pick<Pool, "query">;
  // The setting registration, as the app reads it.
  registration: Gate["registration"];
  proxies: BlockList;
  origin: string;
  log: Logger;
  floorMs?: number;
}

interface Answer {
  status: number;
  body: SignUpAnswer | { code: ErrorCode; fields?: FieldIssue[] };
  retryAfter?: number;
  // Answered at once, without waiting for the floor: only a full limit, the
  // same for every address.
  now?: boolean;
  // What became of it, where the answer does not say: an account that was
  // not made after all.
  outcome?: string;
}

const answered: SignUpAnswer = { next: "confirm_address" };

// What became of a registration, for its line in the log.
function outcomeOf(answer: Answer, note: RegistrationNote): string {
  if (answer.outcome !== undefined) return answer.outcome;
  if (answer.status === 200) return note.created ? "created" : note.refused ? `refused_${note.refused}` : "known_address";
  return "code" in answer.body ? answer.body.code : "failed";
}

export function signUp({ handler, pool, registration, proxies, origin, log, floorMs = signUpFloorMs }: SignUpSetup): RouteHandlerMethod {
  const auth = log.child({ module: "auth" });
  const gate: Gate = { registration, pool, log: auth };
  const answering = bounded(answeringBounds);
  const working = bounded(registrationBounds);
  const checking = bounded(passwordCheckBounds);
  let busySince = -Infinity;
  // A full bound or limit writes one line a minute at most.
  const tooBusy = () => {
    if (performance.now() - busySince <= 60_000) return;
    busySince = performance.now();
    auth.warn({ event: "registration", outcome: "server_busy" }, "Registration was too busy: its bound, its budget or the limit on hashes was full");
  };

  // The library's answer, in the one form of Turfer.
  async function libraryAnswer(response: Response, failedCheck: boolean, request: FastifyRequest, reply: FastifyReply): Promise<Answer> {
    copyCookies(response.headers, reply);
    if (response.ok) return { status: 200, body: answered };
    const sent: unknown = await response.json().catch(() => null);
    const libraryCode = typeof sent === "object" && sent !== null && "code" in sent ? sent.code : undefined;
    if (response.status === 503) {
      return { status: 503, body: { code: "server_busy" }, retryAfter: Number(response.headers.get("retry-after")) || 5, now: true };
    }
    if (response.status === 400 && libraryCode === "PASSWORD_COMPROMISED") return { status: 400, body: { code: "password_breached" } };
    // The library could not write the account. That happens only to an
    // address that had none when it looked: two registrations of one new
    // address at once, the second of which meets the first one's address, or
    // a write that failed. Answered as a known address is, so that the pair
    // never tells that the address had no account (or was invited). The log
    // says what happened, without the address.
    if (libraryCode === "FAILED_TO_CREATE_USER") return { status: 200, body: answered, outcome: "not_created" };
    if (failedCheck) return { status: 503, body: { code: "password_check_unavailable" }, retryAfter: passwordCheckRetryAfter };
    request.log.warn({ status: response.status, libraryCode }, "Registration refused a request");
    return { status: response.status >= 500 ? 500 : 400, body: { code: response.status >= 500 ? "internal_error" : "bad_request" } };
  }

  return async function signUpEmail(request, reply) {
    const started = performance.now();
    // A place from here until the answer has left: past the bound, 503 at
    // once, before the body is checked, so the same for every address.
    let done: () => void;
    try {
      done = await answering.enter();
    } catch (error) {
      if (!(error instanceof Busy)) throw error;
      tooBusy();
      reply.header("retry-after", String(registrationRetryAfter));
      return reply.code(503).send({ code: "server_busy" });
    }
    try {
      return await oneRegistration(request, reply, started);
    } finally {
      done();
    }
  };

  // The registration itself, its line in the log, the floor and the answer.
  async function oneRegistration(request: FastifyRequest, reply: FastifyReply, started: number): Promise<FastifyReply> {
    const note: RegistrationNote = {};
    let answer: Answer;
    try {
      const sent = checkedBody(SignUpRequest, request.body);
      const address = normalAddress(sent.email);
      // A place in the budget first: everything a registration asks of a
      // database, even who may register (through the pool of the app, which
      // every signed-in request shares), waits here, also while closed, so
      // that a wave queues in front of those pools instead of filling them
      // (Codex on turfer#114). Past the budget, at once 503.
      let leave: () => void;
      try {
        leave = await working.enter();
      } catch (error) {
        if (!(error instanceof Busy)) throw error;
        throw Object.assign(new ApiError(503, "server_busy"), { retryAfter: registrationRetryAfter });
      }
      try {
        // Who may register, read for every address before the library looks
        // it up: a known address then does the same reads as a new one, and
        // a slow read shows in both alike. The gate uses this answer.
        // Closed, or unreadable, nothing can be made: the same answer as any
        // refusal, without asking the database of sign-in or the library
        // anything.
        const setting = await settingOf(gate);
        if (setting === "closed" || setting === "unreadable") {
          note.refused = setting;
          answer = { status: 200, body: answered };
        } else {
          note.admission = await admissionOf(gate, address, setting);
          await clearLapsed(pool, auth, address);
          // In the one spelling Turfer counts and hashes it (NFC), so that
          // the library's own count and the check of breaches see the same.
          const body = JSON.stringify({
            name: registeredName,
            email: address,
            password: sent.password.normalize("NFC"),
            locale: sent.locale,
            accepted_terms: sent.accepted_terms,
            at_least_13: sent.at_least_13,
          });
          const { value: response, failed } = await registrationNote.run(note, () =>
            watchOutgoing(passwordCheckTimeoutMs, () => handler(libraryRequest("/sign-up/email", request, origin, body)), checking),
          );
          answer = await libraryAnswer(response, failed, request, reply);
        }
      } finally {
        leave();
      }
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      answer = { status: error.status, body: error.fields ? { code: error.code, fields: error.fields } : { code: error.code } };
      // A full budget of registrations: at once, as a full limit on hashes.
      if ("retryAfter" in error && typeof error.retryAfter === "number") answer = { ...answer, retryAfter: error.retryAfter, now: true };
    }

    const outcome = outcomeOf(answer, note);
    if (outcome === "server_busy") tooBusy();
    else {
      const network = clientNetwork({ peer: request.socket.remoteAddress, headers: request.headers }, proxies);
      auth.info({ event: "registration", outcome, ...(note.created ? { account: note.created } : {}), network }, "A registration");
    }

    if (!answer.now) {
      const left = floorMs - (performance.now() - started);
      if (left > 0) await sleep(left);
    }
    if (answer.retryAfter !== undefined) reply.header("retry-after", String(answer.retryAfter));
    return reply.code(answer.status).send(answer.body);
  }
}

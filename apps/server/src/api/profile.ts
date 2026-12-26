// What every route on a profile's data shares: who is asking, the one
// transaction that names their profile, the rules every synced write follows,
// and Postgres errors turned into codes.
import { type ErrorCode, Locale } from "@turfer/core";
import type { FastifyReply, FastifyRequest } from "fastify";
import { type Kysely, type Transaction, sql } from "kysely";
import pg from "pg";
import type { Logger } from "pino";
import { type Sessions, sessionOf } from "../auth/sessions.ts";
import type { Clock } from "../clock.ts";
import { asProfile } from "../db/postgres.ts";
import { ApiError } from "../http/errors.ts";
import type { NoteCipher } from "../notes.ts";

export interface Api {
  // Who is signed in, and whether they still may be.
  sessions: Sessions;
  // As turfer_app: row security shows each profile only its own rows.
  db: Kysely<unknown>;
  clock: Clock;
  notes: NoteCipher;
  log: Logger;
}

export type Trx = Transaction<unknown>;

export interface Turfer {
  profileId: string;
  locale: Locale;
}

// One question to the library per request: the check before the input
// (askSessionFirst) and the work of the route share its answer.
const sessions = new WeakMap<FastifyRequest, ReturnType<typeof sessionOf>>();

// The session of the request, or unauthenticated. Every route but a public
// one starts here, also one that reads no profile's data.
export async function signedIn(api: Api, request: FastifyRequest, reply: FastifyReply) {
  let asked = sessions.get(request);
  if (!asked) {
    asked = sessionOf(api.sessions, request, reply);
    sessions.set(request, asked);
  }
  const session = await asked;
  if (!session) throw new ApiError(401, "unauthenticated");
  return session;
}

// Runs the work for the signed-in Turfer, in one transaction that names their
// profile: row security then shows nothing of anyone else, also not to a
// query that forgets to filter. Without a session: unauthenticated. The
// profile is made on first use, since sign-in makes only the account.
export async function forProfile<T>(
  api: Api,
  request: FastifyRequest,
  reply: FastifyReply,
  work: (trx: Trx, turfer: Turfer) => Promise<T>,
): Promise<T> {
  const session = await signedIn(api, request, reply);
  const turfer = { profileId: session.user.profileId, locale: Locale.catch("nl").parse(session.user.locale) };
  return asProfile(api.db, turfer.profileId, async (trx) => {
    // Looked for first: an insert that meets the row still runs its trigger,
    // and that would move the profile's clock on every request.
    const { rows } = await sql`select 1 from app.profile`.execute(trx);
    if (rows.length === 0) {
      await sql`insert into app.profile (id) values (${turfer.profileId}) on conflict (id) do nothing`.execute(trx);
    }
    return work(trx, turfer);
  });
}

// A write. Every write of one profile waits for the one before it, so that
// checking the version and writing are one step: two devices on the same
// version cannot both win, the same write sent twice finds the first one
// saved, and two rides at the same time cannot both see room on a day.
export function forWrite<T>(
  api: Api,
  request: FastifyRequest,
  reply: FastifyReply,
  work: (trx: Trx, turfer: Turfer) => Promise<T>,
): Promise<T> {
  return forProfile(api, request, reply, async (trx, turfer) => {
    await sql`select 1 from app.profile where id = ${turfer.profileId} for update`.execute(trx);
    return work(trx, turfer);
  });
}

interface Versioned {
  version: number;
  deleted: boolean;
}

const notFound = () => new ApiError(404, "not_found");

// A write names the version it builds on: 0 for a new row. A device with an
// older version is refused and never overwrites a newer row. The same write
// sent again, after an answer that got lost, gives the same answer instead of
// a conflict. A write on a tombstone with its version brings the row back.
export async function putVersioned<R extends Versioned>({
  current,
  baseVersion,
  same,
  create,
  change,
}: {
  current: R | undefined;
  baseVersion: number;
  // Whether the row already holds what this write asks.
  same: (row: R) => boolean | Promise<boolean>;
  // Undefined when the id belongs to someone else.
  create: () => Promise<R | undefined>;
  change: (row: R) => Promise<R>;
}): Promise<R> {
  if (!current) {
    if (baseVersion !== 0) throw notFound();
    const made = await create();
    if (!made) throw notFound();
    return made;
  }
  if (current.version !== baseVersion) {
    if (!current.deleted && (await same(current))) return current;
    throw new ApiError(409, "version_conflict");
  }
  return change(current);
}

// Wiping is a tombstone with a new version, so other devices hear of it.
// Wiping again gives the same tombstone.
export async function wipeVersioned<R extends Versioned>({
  current,
  baseVersion,
  wipe,
}: {
  current: R | undefined;
  baseVersion: number;
  wipe: () => Promise<R>;
}): Promise<R> {
  if (!current) throw notFound();
  if (current.deleted) return current;
  if (current.version !== baseVersion) throw new ApiError(409, "version_conflict");
  return wipe();
}

// The first row of a query, if any.
export async function one<R>(query: { execute(trx: Trx): Promise<{ rows: R[] }> }, trx: Trx): Promise<R | undefined> {
  return (await query.execute(trx)).rows[0];
}

type Answer = readonly [number, ErrorCode];

// What Postgres refused, as a code of the API. A reference to a row that does
// not exist and one to a row of someone else's get the same code. Anything
// else is a fault of the server and stays a 500.
export async function translated<T>(
  work: () => Promise<T>,
  codes: { reference: Answer; unique?: Record<string, Answer>; check?: Record<string, Answer> },
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof pg.DatabaseError)) throw error;
    const answer =
      error.code === "23503"
        ? codes.reference
        : error.code === "23505"
          ? codes.unique?.[error.constraint ?? ""]
          : error.code === "23514"
            ? codes.check?.[error.constraint ?? ""]
            : undefined;
    if (!answer) throw error;
    throw new ApiError(...answer);
  }
}

// Who is signed in, and whether they still may be (finding M1 of the D2
// review of step 3.8b). The library knows a session that is used at least
// once a week as one that never ends, and asks whether a Google account may
// get in only when it signs in. So every request with a session also asks
// here, before anything else uses the session:
//
// - Is its Google account still one that may get in? A sub taken out of the
//   configuration ends every session of that account at its next request,
//   also while a container with the old list still runs during a rollout.
// - Is it within its limit? 30 days after signing in for a session that
//   stays signed in, one day for one that does not (sessionLimits), however
//   often it is used and whatever the browser kept.
//
// A session that fails either is gone from the database, so that it can
// never come back, and its browser gets its cookies expired. The request is
// then one without a session.
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import type { Logger } from "pino";
import { type Auth, cookiePrefix, sessionCookie, sessionLimits } from "./auth.ts";
import { copyCookies, webHeaders } from "./routes.ts";

export interface Sessions {
  auth: Auth;
  // As turfer_auth, the role of sign-in.
  pool: Pool;
  // The Google accounts that may get in (admittedSubs in auth.ts).
  admitted: ReadonlySet<string>;
  log: Logger;
}

// The cookies of a session, as the library names and sets them. Expired with
// the same attributes, which a __Host- cookie needs.
const cookieNames = [sessionCookie, `${cookiePrefix}.dont_remember`];
const expired = cookieNames.map((name) => `${name}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax`);

type Found = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>;

// The library keeps the times of its sessions on the clock of the system, so
// this limit does too.
function pastItsLimit(session: Found["session"]): boolean {
  const limit = session.staySignedIn ? sessionLimits.staying : sessionLimits.notStaying;
  return Date.now() - session.createdAt.getTime() >= limit * 1000;
}

async function admitted(sessions: Sessions, userId: string): Promise<boolean> {
  const { rows } = await sessions.pool.query(
    `select 1 from auth.account where "userId" = $1 and "providerId" = 'google' and "accountId" = any($2::text[]) limit 1`,
    [userId, [...sessions.admitted]],
  );
  return rows.length > 0;
}

// Ends every session of an account without an admitted Google sub, in one
// statement. The server runs it at its start (index.ts): a sub taken out of
// the configuration then also ends the sessions that are never used again,
// such as one of a lost phone, so that they cannot come back with the sub.
// The check at every request (sessionOf) covers a container with an older
// list during a rollout. The log names only how many.
export async function endSessionsNotAdmitted(pool: Pick<Pool, "query">, admitted: ReadonlySet<string>, log: Pick<Logger, "info">): Promise<number> {
  const { rowCount } = await pool.query(
    `delete from auth.session s where not exists (
      select 1 from auth.account a where a."userId" = s."userId" and a."providerId" = 'google' and a."accountId" = any($1::text[]))`,
    [[...admitted]],
  );
  const ended = rowCount ?? 0;
  if (ended > 0) log.info({ module: "auth", ended }, `Ended ${String(ended)} sessions of accounts that may not get in`);
  return ended;
}

// The session of the request, or null. The library may renew it: then the
// cookie with the new expiry goes along with the answer.
export async function sessionOf(sessions: Sessions, request: FastifyRequest, reply: FastifyReply): Promise<Found | null> {
  const { headers, response } = await sessions.auth.api.getSession({ headers: webHeaders(request), returnHeaders: true });
  if (response === null) {
    copyCookies(headers, reply);
    return null;
  }
  const reason = pastItsLimit(response.session) ? "limit" : (await admitted(sessions, response.user.id)) ? null : "account";
  if (reason === null) {
    copyCookies(headers, reply);
    return response;
  }
  await sessions.pool.query("delete from auth.session where id = $1", [response.session.id]);
  reply.header("set-cookie", expired);
  sessions.log.info({ module: "auth", reason }, "A session ended");
  return null;
}

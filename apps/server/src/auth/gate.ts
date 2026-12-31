// Who may make an account with e-mail and password (step 4.1). Better Auth
// asks this through user.validateUserInfo (auth.ts) before it creates a user
// on any path, so that no way of registering, also one a later plugin adds,
// passes by it. It reads the setting registration:
//
// - closed refuses every address, also an invited one;
// - invite_only lets in an address that has an invitation that did not
//   lapse, compared in small letters as the library keeps it;
// - open lets in any address.
//
// A setting that cannot be read refuses, and so does a registration without
// both plain yeses (the terms and the age). A refusal gives the same answer
// as an account that was made: the library turns it into its answer for a
// known address (requireEmailVerification in auth.ts), and no mail leaves.
import { AsyncLocalStorage } from "node:async_hooks";
import { agreesToTerms, normalAddress } from "@turfer/core";
import type { Pool } from "pg";
import type { Logger } from "pino";
import type { SettingValue } from "../settings.ts";

export type Registration = SettingValue<"registration">;

// What became of one registration, for its line in the log: the gate notes a
// refusal, the hook of a new user its id. Neither: the address was known.
export interface RegistrationNote {
  refused?: "closed" | "not_invited" | "no_agreement" | "unreadable";
  created?: string;
}
export const registrationNote = new AsyncLocalStorage<RegistrationNote>();

export interface Gate {
  // The setting registration, as the app reads it (settings.ts).
  registration: () => Promise<Registration>;
  // As turfer_auth, which reads the invitations.
  pool: Pick<Pool, "query">;
  log: Pick<Logger, "warn">;
}

const codeOf = (error: unknown) => (error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "unknown");

export async function mayRegister(gate: Gate, email: string, body: unknown): Promise<boolean> {
  const note = registrationNote.getStore();
  const refuse = (reason: NonNullable<RegistrationNote["refused"]>) => {
    if (note) note.refused = reason;
    return false;
  };
  if (!agreesToTerms(body)) return refuse("no_agreement");
  try {
    const registration = await gate.registration();
    if (registration === "open") return true;
    if (registration !== "invite_only") return refuse("closed");
    const { rows } = await gate.pool.query(`select 1 from auth.invitation where address = $1 and expires_at > now()`, [normalAddress(email)]);
    return rows.length > 0 || refuse("not_invited");
  } catch (error) {
    gate.log.warn({ module: "auth", code: codeOf(error) }, "Could not read who may register; refused");
    return refuse("unreadable");
  }
}

// Registrations whose address was never confirmed lapse after a day, and
// invitations after their 30 days. The next registration clears a few of
// each, oldest first: the planner of tasks comes only with step 5.1. Only
// an account with a password and nothing else: an account of Google keeps
// its own state. When it fails, the registration goes on; the log has only
// the code.
export const unconfirmedLapsesAfterHours = 24;
const clearedAtOnce = 20;

export async function clearLapsed(pool: Pick<Pool, "query">, log: Pick<Logger, "warn">): Promise<void> {
  try {
    await pool.query(
      `delete from auth."user" where id in (
        select u.id from auth."user" u
        where not u."emailVerified" and u."createdAt" < now() - make_interval(hours => $1::int)
          and exists (select 1 from auth.account a where a."userId" = u.id and a."providerId" = 'credential')
          and not exists (select 1 from auth.account a where a."userId" = u.id and a."providerId" <> 'credential')
        order by u."createdAt" limit $2)`,
      [unconfirmedLapsesAfterHours, clearedAtOnce],
    );
    await pool.query(
      `delete from auth.invitation where address in (select address from auth.invitation where expires_at <= now() order by expires_at limit $1)`,
      [clearedAtOnce],
    );
  } catch (error) {
    log.warn({ module: "auth", code: codeOf(error) }, "Could not clear lapsed registrations");
  }
}

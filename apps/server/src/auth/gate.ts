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
//
// Who may register is read once, when a registration gets its place in the
// budget (sign-up.ts), and holds for that registration (Beslissingen
// 2026-12-31, on the security architecture of CodeRabbit on turfer#114):
// closing registration or withdrawing an invitation stops every
// registration that reads after it, not the few already on their way. Those
// are at most as many as work at once (registrationBounds), and each makes
// at most an unconfirmed account, without a session.
import { AsyncLocalStorage } from "node:async_hooks";
import { agreesToTerms, normalAddress } from "@turfer/core";
import type { Pool } from "pg";
import type { Logger } from "pino";
import type { SettingValue } from "../settings.ts";

export type Registration = SettingValue<"registration">;

// Who may register with one address: the setting, and whether the address
// has an invitation that did not lapse. Unreadable refuses.
export interface Admission {
  registration: Registration | "unreadable";
  invited: boolean;
}

// What one registration carries through the library: who may register,
// read before the library looks at the address (sign-up.ts), so that a known
// and a new address do the same reads, however slow they are; and, for its
// line in the log, a refusal of the gate or the id of a new user. Neither:
// the address was known.
export interface RegistrationNote {
  admission?: Admission;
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

export const codeOf = (error: unknown) => (error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "unknown");

// The setting registration, or unreadable.
export async function settingOf(gate: Gate): Promise<Admission["registration"]> {
  try {
    return await gate.registration();
  } catch (error) {
    gate.log.warn({ module: "auth", code: codeOf(error) }, "Could not read who may register; refused");
    return "unreadable";
  }
}

// Who may register with an address. The invitations are read only while
// registration is invite_only: that depends on the setting, never on the
// address.
export async function admissionOf(gate: Gate, email: string, registration?: Admission["registration"]): Promise<Admission> {
  const setting = registration ?? (await settingOf(gate));
  if (setting !== "invite_only") return { registration: setting, invited: false };
  try {
    const { rows } = await gate.pool.query(`select 1 from auth.invitation where address = $1 and expires_at > now()`, [normalAddress(email)]);
    return { registration: setting, invited: rows.length > 0 };
  } catch (error) {
    gate.log.warn({ module: "auth", code: codeOf(error) }, "Could not read the invitations; refused");
    return { registration: "unreadable", invited: false };
  }
}

export async function mayRegister(gate: Gate, email: string, body: unknown): Promise<boolean> {
  const note = registrationNote.getStore();
  const refuse = (reason: NonNullable<RegistrationNote["refused"]>) => {
    if (note) note.refused = reason;
    return false;
  };
  if (!agreesToTerms(body)) return refuse("no_agreement");
  // As read before the library looked at the address, or now, on a path
  // that did not read it first.
  const { registration, invited } = note?.admission ?? (await admissionOf(gate, email));
  if (registration === "unreadable") return refuse("unreadable");
  if (registration === "open") return true;
  if (registration !== "invite_only") return refuse("closed");
  return invited || refuse("not_invited");
}

// Registrations whose address was never confirmed lapse after a day, and
// invitations after their 30 days. The next registration clears a few of
// each, oldest first: the planner of tasks comes only with step 5.1. Also
// its own address, if that lapsed, however many lapsed before it: else the
// new registration would meet the old one and be dropped unseen. Never an
// account with another provider than a password: an account of Google keeps
// its own state. A user row without any account row goes too, as from a
// write that stopped halfway. When it fails, the registration goes on; the
// log has only the code.
export const unconfirmedLapsesAfterHours = 24;
const clearedAtOnce = 20;

const lapsed = `not u."emailVerified" and u."createdAt" < now() - make_interval(hours => $1::int)
  and not exists (select 1 from auth.account a where a."userId" = u.id and a."providerId" <> 'credential')`;

export async function clearLapsed(pool: Pick<Pool, "query">, log: Pick<Logger, "warn">, address: string): Promise<void> {
  try {
    await pool.query(`delete from auth."user" u where u.email = $2 and ${lapsed}`, [unconfirmedLapsesAfterHours, normalAddress(address)]);
    // Deleted only if it is still lapsed when it is deleted, as the
    // invitations below: an address confirmed meanwhile (step 4.2) stays.
    // Outside the brackets u is the row deleted; inside, the row chosen.
    await pool.query(
      `delete from auth."user" u where u.id in (select u.id from auth."user" u where ${lapsed} order by u."createdAt" limit $2) and ${lapsed}`,
      [unconfirmedLapsesAfterHours, clearedAtOnce],
    );
    // Deleted only if it is still lapsed when it is deleted: the owner may
    // renew one meanwhile, and the renewal stays.
    await pool.query(
      `delete from auth.invitation where address in (select address from auth.invitation where expires_at <= now() order by expires_at limit $1)
         and expires_at <= now()`,
      [clearedAtOnce],
    );
  } catch (error) {
    log.warn({ module: "auth", code: codeOf(error) }, "Could not clear lapsed registrations");
  }
}

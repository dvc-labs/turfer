// Passwords, hashed with Argon2id by Node itself (crypto.argon2), never by a
// package: no native code comes in with it, and Turfer writes no
// cryptography of its own. Better Auth calls hash and verify below on every
// path that sets or checks a password, its own dummy hash for an unknown
// address included (step 4.1; accounts.md in turfer-ops).
//
// - The cost is set A of OWASP: 19 MiB, 2 passes, 1 lane. Measured in the
//   image of the server, a hash takes some 16 ms of one CPU.
// - A pepper goes in as Argon2's own secret: a key from PASSWORD_PEPPERS that
//   is never in the database, so that whoever takes the database or a backup
//   alone cannot try passwords against it. The hash names the version of its
//   pepper, so that a new pepper can join while the old hashes still open.
// - The password counts in one spelling (NFC): é as one character or as e
//   and an accent is the same password (NIST SP 800-63B-4). It is never
//   trimmed or shortened.
// - Every hash and every check goes through one limit: each takes its 19 MiB
//   outside the heap and a thread of the pool, so only a few run at once. One
//   that finds no place gets 503 server_busy with Retry-After, before any
//   hashing.
// - Only the asynchronous Argon2 of Node: the synchronous one would stop
//   every other request for as long as it hashes (lint refuses it).
import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { APIError } from "better-auth/api";
import type { VersionedKeys } from "../config.ts";
import { type Bounds, Busy, bounded } from "../http/bounded.ts";

// Set A of the Password Storage Cheat Sheet of OWASP; memory in KiB.
export const argon2Cost = { memory: 19_456, passes: 2, parallelism: 1 } as const;
const saltBytes = 16;
const hashBytes = 32;

// Two at once: with two CPUs, more at once hashed slower in total and held up
// the thread that answers requests (measured in the image, 2026-12-31). Eight
// wait at most, for two seconds at most. 2 × 19 MiB is counted in the memory
// of the container (tests/compose.test.ts).
export const hashingBounds: Bounds = { atOnce: 2, waiting: 8, waitMs: 2_000 };

// The seconds a refused request is told to wait: a place comes free within
// some tens of milliseconds, so a few seconds is plenty.
export const hashRetryAfter = 5;

// What a stored hash may ask before verify spends any work on it. A row that
// asks more memory or passes was changed, and would let one check take the
// memory of the server; one that asks less is weaker than Turfer hashes.
const storedBounds = { memory: [argon2Cost.memory, 65_536], passes: [1, 4] } as const;

export interface HashWorkParameters {
  message: string;
  nonce: Buffer;
  secret: Buffer;
  memory: number;
  passes: number;
}
export type HashWork = (parameters: HashWorkParameters) => Promise<Buffer>;

// Node's own Argon2id, on a thread of the pool: the request thread goes on.
const argon2idOfNode: HashWork = ({ message, nonce, secret, memory, passes }) =>
  new Promise((resolve, reject) => {
    argon2(
      "argon2id",
      { message, nonce, secret, memory, passes, parallelism: argon2Cost.parallelism, tagLength: hashBytes },
      (error, hash) => (error ? reject(error) : resolve(hash)),
    );
  });

// PHC text uses base64 without its padding.
const b64 = (bytes: Buffer) => bytes.toString("base64").replace(/=+$/, "");

// $argon2id$v=19$m=19456,t=2,p=1,k=1$<salt>$<hash>: k is the version of the
// pepper (PASSWORD_PEPPERS).
const phc = /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,3}),p=1,k=([1-9]\d{0,5})\$([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/;

interface Stored {
  memory: number;
  passes: number;
  pepper: string;
  salt: Buffer;
  hash: Buffer;
}

function read(text: string, peppers: VersionedKeys): Stored | null {
  const match = phc.exec(text);
  if (!match) return null;
  const [memory, passes, version] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const pepper = peppers.keys.get(version);
  const within = (value: number, [low, high]: readonly [number, number]) => value >= low && value <= high;
  if (pepper === undefined || !within(memory, storedBounds.memory) || !within(passes, storedBounds.passes)) return null;
  const salt = Buffer.from(match[4] ?? "", "base64");
  const hash = Buffer.from(match[5] ?? "", "base64");
  if (salt.length !== saltBytes || hash.length !== hashBytes) return null;
  return { memory, passes, pepper, salt, hash };
}

// The refusal of a full limit, as the library passes it on: its status, its
// code and its header reach the browser through send() in routes.ts.
const busy = () =>
  new APIError("SERVICE_UNAVAILABLE", { code: "server_busy", message: "Too many passwords are hashed at once" }, { "retry-after": String(hashRetryAfter) });

export interface PasswordHashingSetup {
  peppers: VersionedKeys;
  // Node's Argon2id; a test hands in work of its own to time or count it.
  work?: HashWork;
  bounds?: Bounds;
}

export function passwordHashing({ peppers, work = argon2idOfNode, bounds = hashingBounds }: PasswordHashingSetup) {
  const limit = bounded(bounds);
  const limited = async (parameters: HashWorkParameters) => {
    try {
      return await limit.run(() => work(parameters));
    } catch (error) {
      if (error instanceof Busy) throw busy();
      throw error;
    }
  };

  return {
    work,
    load: () => limit.load(),

    async hash(password: string): Promise<string> {
      const version = peppers.current;
      const salt = randomBytes(saltBytes);
      const hash = await limited({
        message: password.normalize("NFC"),
        nonce: salt,
        secret: Buffer.from(peppers.keys.get(version) ?? ""),
        memory: argon2Cost.memory,
        passes: argon2Cost.passes,
      });
      return `$argon2id$v=19$m=${String(argon2Cost.memory)},t=${String(argon2Cost.passes)},p=1,k=${String(version)}$${b64(salt)}$${b64(hash)}`;
    },

    // false for a wrong password, and for any text that is no hash of Turfer
    // within its bounds, without hashing.
    async verify({ hash, password }: { hash: string; password: string }): Promise<boolean> {
      const stored = read(hash, peppers);
      if (!stored) return false;
      const made = await limited({
        message: password.normalize("NFC"),
        nonce: stored.salt,
        secret: Buffer.from(stored.pepper),
        memory: stored.memory,
        passes: stored.passes,
      });
      return timingSafeEqual(made, stored.hash);
    },
  };
}

export type PasswordHashing = ReturnType<typeof passwordHashing>;

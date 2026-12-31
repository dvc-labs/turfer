// Passwords are hashed with Argon2id by Node itself, with a pepper that is
// never in the database, through one limit for every hash (step 4.1;
// accounts.md in turfer-ops). Made-up passwords and peppers only.
import { setTimeout as sleep } from "node:timers/promises";
import { isAPIError } from "better-auth/api";
import { describe, expect, it } from "vitest";
import { type HashWork, argon2Cost, hashingBounds, passwordHashing } from "../apps/server/src/auth/passwords.ts";
import type { VersionedKeys } from "../apps/server/src/config.ts";

const pepper = (entries: [number, string][]): VersionedKeys => ({
  current: Math.max(...entries.map(([version]) => version)),
  keys: new Map(entries),
});
const first = "invented-pepper-0123456789abcdefghijklmnopqrstu";
const second = "invented-second-pepper-0123456789abcdefghijklm";
const peppers = pepper([[1, first]]);

// The real work of Node, counted.
function countedWork() {
  const calls: Parameters<HashWork>[0][] = [];
  const real = passwordHashing({ peppers }).work;
  const work: HashWork = (parameters) => {
    calls.push(parameters);
    return real(parameters);
  };
  return { work, calls };
}

// Work that waits until the test lets it end.
function heldWork() {
  const waiting: (() => void)[] = [];
  let calls = 0;
  const work: HashWork = async () => {
    calls++;
    await new Promise<void>((resolve) => waiting.push(resolve));
    return Buffer.alloc(32);
  };
  return { work, calls: () => calls, releaseAll: () => waiting.splice(0).forEach((release) => release()) };
}

describe("a hash of a password", () => {
  const hashing = passwordHashing({ peppers });

  it("is PHC text of Argon2id with its cost, the version of its pepper, a salt of 16 bytes and 32 bytes of hash", async () => {
    const hash = await hashing.hash("correct horse battery staple");

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1,k=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    expect(argon2Cost).toEqual({ memory: 19_456, passes: 2, parallelism: 1 });
  });

  it("differs every time for the same password", async () => {
    const [one, two] = await Promise.all([hashing.hash("same password"), hashing.hash("same password")]);

    expect(one).not.toBe(two);
    expect(await hashing.verify({ hash: one, password: "same password" })).toBe(true);
    expect(await hashing.verify({ hash: two, password: "same password" })).toBe(true);
  });

  it("opens with the right password only, never trimmed or shortened", async () => {
    const hash = await hashing.hash(" with spaces around ");

    expect(await hashing.verify({ hash, password: " with spaces around " })).toBe(true);
    expect(await hashing.verify({ hash, password: "with spaces around" })).toBe(false);
    expect(await hashing.verify({ hash, password: " with spaces around" })).toBe(false);
  });

  // One spelling for letters with an accent: é as one character, or as e and
  // an accent, is the same password (NFC, NIST SP 800-63B-4).
  it("takes café with é as one character and as e plus an accent for the same password", async () => {
    const composed = "café au lait";
    const decomposed = "cafe\u0301 au lait";
    expect(composed).not.toBe(decomposed);

    expect(await hashing.verify({ hash: await hashing.hash(composed), password: decomposed })).toBe(true);
    expect(await hashing.verify({ hash: await hashing.hash(decomposed), password: composed })).toBe(true);
  });

  it("asks Node's own Argon2id, with its cost and the pepper as its secret", async () => {
    const { work, calls } = countedWork();
    await passwordHashing({ peppers, work }).hash("a password");

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ memory: 19_456, passes: 2, message: "a password" });
    expect(calls[0]?.nonce).toHaveLength(16);
    expect(calls[0]?.secret.toString()).toBe(first);
  });
});

describe("the pepper", () => {
  it("is part of the hash: another pepper does not open it", async () => {
    const hash = await passwordHashing({ peppers }).hash("a password");
    const other = passwordHashing({ peppers: pepper([[1, second]]) });

    expect(await other.verify({ hash, password: "a password" })).toBe(false);
  });

  // A new pepper joins as a higher version: new hashes take it, and every
  // hash made with the old one still opens while that version is listed.
  it("takes a new version for new hashes, and keeps opening the old ones", async () => {
    const old = await passwordHashing({ peppers }).hash("a password");
    const both = passwordHashing({ peppers: pepper([[2, second], [1, first]]) });
    const fresh = await both.hash("a password");

    expect(fresh).toContain(",k=2$");
    expect(await both.verify({ hash: old, password: "a password" })).toBe(true);
    expect(await both.verify({ hash: fresh, password: "a password" })).toBe(true);
  });

  it("opens nothing of a version that is no longer listed", async () => {
    const old = await passwordHashing({ peppers }).hash("a password");
    const { work, calls } = countedWork();

    expect(await passwordHashing({ peppers: pepper([[2, second]]), work }).verify({ hash: old, password: "a password" })).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

// verify reads the cost from the stored text. A row that was changed, or is
// no hash of Turfer at all, is refused before any work: a cost far above
// Turfer's own would let one row take the memory of the server.
describe("a stored hash that verify refuses without hashing", () => {
  const made = passwordHashing({ peppers }).hash("a password");

  it.each([
    ["a memory above the bound", (hash: string) => hash.replace("m=19456", "m=1048576")],
    ["a memory below Turfer's", (hash: string) => hash.replace("m=19456", "m=4096")],
    ["more passes than the bound", (hash: string) => hash.replace("t=2", "t=50")],
    ["more than one lane", (hash: string) => hash.replace("p=1", "p=4")],
    ["another kind of Argon2", (hash: string) => hash.replace("$argon2id$", "$argon2i$")],
    ["another version of Argon2", (hash: string) => hash.replace("v=19", "v=16")],
    ["no version of the pepper", (hash: string) => hash.replace(",k=1", "")],
    ["a short salt", (hash: string) => hash.replace(/\$([A-Za-z0-9+/]{22})\$/, (_whole, salt: string) => `$${salt.slice(4)}$`)],
    ["a short hash", (hash: string) => hash.slice(0, -4)],
    ["something after it", (hash: string) => `${hash}$more`],
    ["a hash of scrypt", () => "0123456789abcdef0123456789abcdef:" + "ab".repeat(64)],
    ["nothing", () => ""],
  ])("%s", async (_case, change) => {
    const { work, calls } = countedWork();
    const hashing = passwordHashing({ peppers, work });

    expect(await hashing.verify({ hash: change(await made), password: "a password" })).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

// Every hash takes some 19 MiB outside the heap and a thread of the pool, so
// a fixed number run at once, behind a short queue. Whoever finds no place
// gets 503 server_busy with Retry-After at once, before any hashing.
describe("the limit on hashes", () => {
  it("lets 2 hash at once and 8 wait, and answers the next one at once with 503 server_busy and Retry-After", async () => {
    expect(hashingBounds).toEqual({ atOnce: 2, waiting: 8, waitMs: 2_000 });
    const held = heldWork();
    const hashing = passwordHashing({ peppers, work: held.work });
    const placed = Array.from({ length: 10 }, (_, n) => hashing.hash(`password ${String(n)}`));
    await sleep(5);
    expect(held.calls()).toBe(2);

    const started = performance.now();
    const refused = await hashing.hash("one too many").catch((error: unknown) => error);

    expect(performance.now() - started).toBeLessThan(50);
    expect(held.calls()).toBe(2);
    expect(isAPIError(refused)).toBe(true);
    expect(refused).toMatchObject({ statusCode: 503, body: { code: "server_busy" } });
    expect((refused as { headers: Record<string, string> }).headers).toMatchObject({ "retry-after": "5" });

    // The places go on as each one ends, until all ten have hashed.
    while (held.calls() < 10) {
      held.releaseAll();
      await sleep(1);
    }
    held.releaseAll();
    await Promise.all(placed);
  });

  it("counts verify and hash in the same limit", async () => {
    const held = heldWork();
    const hashing = passwordHashing({ peppers, work: held.work, bounds: { atOnce: 1, waiting: 0, waitMs: 1_000 } });
    const stored = await passwordHashing({ peppers }).hash("a password");
    const running = hashing.hash("a password");
    await sleep(5);

    await expect(hashing.verify({ hash: stored, password: "a password" })).rejects.toMatchObject({ statusCode: 503 });

    held.releaseAll();
    await running;
  });
});

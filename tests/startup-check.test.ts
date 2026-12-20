// The app starts only on a database that has exactly the migrations of its
// own version. The migration job is a Coolify resource of its own, so
// nothing else keeps the order: a new app that starts first waits for it,
// and an app older than its database stops at once.
import { describe, expect, it } from "vitest";
import { TestClock } from "../apps/server/src/clock.ts";
import {
  type MigrationState,
  StartupError,
  compareMigrations,
  waitForDatabase,
} from "../apps/server/src/db/startup-check.ts";

const own = ["0001_foundation", "0002_auth", "0003_more"];

describe("comparing the migrations", () => {
  it("is ready when the database has exactly the app's migrations", () => {
    expect(compareMigrations(own, [...own])).toEqual({ kind: "ready" });
  });

  it("is behind when the database lacks some, and names them in order", () => {
    expect(compareMigrations(own, ["0001_foundation"])).toEqual({
      kind: "behind",
      missing: ["0002_auth", "0003_more"],
    });
  });

  it("is ahead when the database has one the app does not know", () => {
    expect(compareMigrations(own, [...own, "0004_newer"])).toEqual({ kind: "ahead", unknown: ["0004_newer"] });
  });

  // Another branch, or a migration that was renamed: waiting cannot fix it.
  it("is ahead when the database has another migration in place of one of the app's", () => {
    expect(compareMigrations(own, ["0001_foundation", "0002_other"])).toEqual({
      kind: "ahead",
      unknown: ["0002_other"],
    });
  });
});

// A check that answers from a list, one state per call, and then keeps
// giving the last one. Sleeping moves the test clock on.
function scenario(states: MigrationState[]) {
  const clock = new TestClock("2026-12-19T10:00:00Z");
  const lines: string[] = [];
  let calls = 0;
  let slept = 0;
  const options = {
    check: () => Promise.resolve(states[Math.min(calls++, states.length - 1)] as MigrationState),
    clock,
    sleep: (ms: number) => {
      slept += ms;
      clock.advance({ milliseconds: ms });
      return Promise.resolve();
    },
    log: {
      info: (line: string) => void lines.push(`info ${line}`),
      warn: (line: string) => void lines.push(`warn ${line}`),
    },
  };
  return { options, lines, calls: () => calls, slept: () => slept };
}

const behind: MigrationState = { kind: "behind", missing: ["0003_more"] };
const unreachable: MigrationState = { kind: "unreachable", reason: "ECONNREFUSED" };
const unlisted: MigrationState = { kind: "unlisted", reason: "42501" };

async function failure(run: Promise<unknown>) {
  try {
    await run;
  } catch (error) {
    return error;
  }
  throw new Error("It did not fail.");
}

describe("waiting for the database at the start", () => {
  it("starts at once on a database that fits", async () => {
    const s = scenario([{ kind: "ready" }]);

    await waitForDatabase(s.options);

    expect(s.calls()).toBe(1);
    expect(s.slept()).toBe(0);
    expect(s.lines).toEqual(["info The database has the migrations of this version."]);
  });

  it("waits while the database is behind, and starts once the migrations ran", async () => {
    const s = scenario([behind, behind, behind, { kind: "ready" }]);

    await waitForDatabase(s.options);

    expect(s.calls()).toBe(4);
    expect(s.slept()).toBe(15_000);
    // One line per state, not one per try.
    expect(s.lines).toEqual([
      "warn The database lacks 1 migration of this version (0003_more). Waiting for the migration job.",
      "info The database has the migrations of this version.",
    ]);
  });

  // An empty database has no list yet, and before 0010 the app may not read
  // it. Either way the migrations of this version have not run; the log says
  // so with the code, instead of naming every migration as missing.
  it("waits while it may not read the list of migrations, and says so", async () => {
    const s = scenario([unlisted, unlisted, { kind: "ready" }]);

    await waitForDatabase(s.options);

    expect(s.calls()).toBe(3);
    expect(s.lines).toEqual([
      "warn The list of migrations cannot be read (42501), so which migrations ran is unknown. Waiting for the migration job.",
      "info The database has the migrations of this version.",
    ]);
  });

  it("gives up after five minutes without a list it may read, as behind", async () => {
    const s = scenario([unlisted]);

    const error = await failure(waitForDatabase(s.options));

    expect((error as StartupError).code).toBe("database_behind");
    expect((error as StartupError).message).toBe(
      "The list of migrations still cannot be read (42501) after 5 minutes. Has the migration job run?",
    );
  });

  it("waits while the database cannot be reached, and starts once it answers", async () => {
    const s = scenario([unreachable, unreachable, { kind: "ready" }]);

    await waitForDatabase(s.options);

    expect(s.calls()).toBe(3);
    expect(s.lines[0]).toBe("warn The database cannot be read (ECONNREFUSED). Trying again.");
  });

  // An older version must never run on a newer database: it would not know
  // the tables as they are now. Waiting would not change that.
  it("stops at once on a database that is ahead of it", async () => {
    const s = scenario([{ kind: "ahead", unknown: ["0004_newer"] }, { kind: "ready" }]);

    const error = await failure(waitForDatabase(s.options));

    expect(error).toBeInstanceOf(StartupError);
    expect((error as StartupError).code).toBe("database_ahead");
    expect((error as StartupError).message).toBe(
      "The database has 1 migration this version does not know (0004_newer). This version is older than the database and does not start.",
    );
    expect(s.calls()).toBe(1);
    expect(s.slept()).toBe(0);
  });

  it("gives up after five minutes behind, so that Docker starts it again", async () => {
    const s = scenario([behind]);

    const error = await failure(waitForDatabase(s.options));

    expect((error as StartupError).code).toBe("database_behind");
    expect((error as StartupError).message).toBe(
      "The database still lacks 1 migration of this version (0003_more) after 5 minutes. Has the migration job run?",
    );
    expect(s.slept()).toBe(5 * 60_000);
    expect(s.calls()).toBe(61);
  });

  it("gives up after five minutes without an answer", async () => {
    const s = scenario([unreachable]);

    const error = await failure(waitForDatabase(s.options));

    expect((error as StartupError).code).toBe("database_unreachable");
    expect((error as StartupError).message).toBe("The database could not be read for 5 minutes (ECONNREFUSED).");
  });

  // A query that waits for a lock, or a connection that went silent, never
  // comes back by itself. The five minutes must hold then too.
  it("gives up after five minutes when a check never answers", async () => {
    const s = scenario([]);
    let calls = 0;
    const never = () => {
      calls++;
      return new Promise<MigrationState>(() => undefined);
    };

    const error = await failure(waitForDatabase({ ...s.options, check: never, checkTimeoutMs: 5 }));

    expect((error as StartupError).code).toBe("database_unreachable");
    expect((error as StartupError).message).toBe("The database could not be read for 5 minutes (timeout).");
    expect(calls).toBe(61);
    expect(s.lines).toEqual(["warn The database cannot be read (timeout). Trying again."]);
  });

  it("does not cut off a check that answers in time", async () => {
    const s = scenario([]);
    const slow = () => new Promise<MigrationState>((resolve) => setTimeout(() => resolve({ kind: "ready" }), 20));

    await waitForDatabase({ ...s.options, check: slow, checkTimeoutMs: 2_000 });

    expect(s.lines).toEqual(["info The database has the migrations of this version."]);
  });

  it("logs again when the state changes", async () => {
    const s = scenario([unreachable, behind, behind, { kind: "ready" }]);

    await waitForDatabase(s.options);

    expect(s.lines.map((line) => line.split(" ")[0])).toEqual(["warn", "warn", "info"]);
  });
});

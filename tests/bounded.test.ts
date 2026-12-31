// Work that a visitor without a session can set off, such as hashing a
// password, runs a fixed number at a time behind a short queue. Whoever finds
// no place, or waits too long, is refused at once and nothing of the work is
// done (accounts.md in turfer-ops, step 4.1).
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { Busy, bounded } from "../apps/server/src/http/bounded.ts";

// A task that waits until the test lets it end.
function heldTask() {
  let release = () => undefined as void;
  let started = false;
  const done = new Promise<void>((resolve) => (release = resolve));
  return {
    run: async () => {
      started = true;
      await done;
      return "done";
    },
    started: () => started,
    release: () => release(),
  };
}

describe("bounded work", () => {
  it("runs at most so many at once, and the next one when one ends", async () => {
    const limit = bounded({ atOnce: 2, waiting: 4, waitMs: 1_000 });
    const tasks = [heldTask(), heldTask(), heldTask()];
    const runs = tasks.map((task) => limit.run(task.run));
    await sleep(5);

    expect(tasks.map((task) => task.started())).toEqual([true, true, false]);
    expect(limit.load()).toEqual({ running: 2, waiting: 1 });

    tasks[0]?.release();
    await runs[0];
    await sleep(5);
    expect(tasks[2]?.started()).toBe(true);
    expect(limit.load()).toEqual({ running: 2, waiting: 0 });

    tasks[1]?.release();
    tasks[2]?.release();
    await Promise.all(runs);
    expect(limit.load()).toEqual({ running: 0, waiting: 0 });
  });

  it("refuses at once when the queue is full, without starting the work", async () => {
    const limit = bounded({ atOnce: 1, waiting: 1, waitMs: 1_000 });
    const [first, second, third] = [heldTask(), heldTask(), heldTask()];
    const one = limit.run(first.run);
    const two = limit.run(second.run);

    const started = performance.now();
    await expect(limit.run(third.run)).rejects.toBeInstanceOf(Busy);
    expect(performance.now() - started).toBeLessThan(50);
    expect(third.started()).toBe(false);

    first.release();
    second.release();
    await Promise.all([one, two]);
  });

  it("refuses one that waited too long, and it never starts", async () => {
    const limit = bounded({ atOnce: 1, waiting: 4, waitMs: 30 });
    const [first, second] = [heldTask(), heldTask()];
    const one = limit.run(first.run);

    await expect(limit.run(second.run)).rejects.toBeInstanceOf(Busy);
    expect(second.started()).toBe(false);
    expect(limit.load()).toEqual({ running: 1, waiting: 0 });

    first.release();
    await one;
    expect(limit.load()).toEqual({ running: 0, waiting: 0 });
  });

  it("frees the place of a task that fails", async () => {
    const limit = bounded({ atOnce: 1, waiting: 1, waitMs: 1_000 });

    await expect(limit.run(() => Promise.reject(new Error("broken")))).rejects.toThrow("broken");
    expect(limit.load()).toEqual({ running: 0, waiting: 0 });
    await expect(limit.run(() => Promise.resolve("next"))).resolves.toBe("next");
  });

  it("hands places on in the order they were asked", async () => {
    const limit = bounded({ atOnce: 1, waiting: 3, waitMs: 1_000 });
    const order: number[] = [];
    const first = heldTask();
    const runs = [limit.run(first.run), ...[1, 2, 3].map((n) => limit.run(() => Promise.resolve(void order.push(n))))];

    first.release();
    await Promise.all(runs);
    expect(order).toEqual([1, 2, 3]);
  });

  // A caller that stops while it waits, such as a call out whose time is up,
  // leaves the queue at once, and its waiting place is free for the next one
  // (CodeRabbit on turfer#114).
  it("frees a waiting place at once when the one waiting stops", async () => {
    const limit = bounded({ atOnce: 1, waiting: 1, waitMs: 1_000 });
    const leaveFirst = await limit.enter();
    const caller = new AbortController();
    const second = limit.enter(caller.signal);
    await sleep(5);
    expect(limit.load()).toEqual({ running: 1, waiting: 1 });

    const stopped = performance.now();
    caller.abort();

    await expect(second).rejects.toThrow(/abort/i);
    expect(performance.now() - stopped).toBeLessThan(50);
    expect(limit.load()).toEqual({ running: 1, waiting: 0 });
    leaveFirst();
    expect(limit.load()).toEqual({ running: 0, waiting: 0 });
  });

  it("refuses at once a caller that stopped before it asked, and keeps no place for it", async () => {
    const limit = bounded({ atOnce: 1, waiting: 1, waitMs: 1_000 });
    const caller = new AbortController();
    caller.abort();

    await expect(limit.enter(caller.signal)).rejects.toThrow(/abort/i);
    expect(limit.load()).toEqual({ running: 0, waiting: 0 });
  });

  // A stop that comes once the place was given is the caller's to handle:
  // the place is its own and is freed once, and the next one waiting keeps
  // its turn.
  it("keeps the queue whole when a caller stops just as it gets its place", async () => {
    const limit = bounded({ atOnce: 1, waiting: 2, waitMs: 1_000 });
    const leaveFirst = await limit.enter();
    const caller = new AbortController();
    const second = limit.enter(caller.signal);
    const third = limit.enter();
    await sleep(5);

    leaveFirst();
    caller.abort();
    const leaveSecond = await second;
    leaveSecond();
    leaveSecond();
    const leaveThird = await third;

    expect(limit.load()).toEqual({ running: 1, waiting: 0 });
    leaveThird();
    expect(limit.load()).toEqual({ running: 0, waiting: 0 });
  });
});

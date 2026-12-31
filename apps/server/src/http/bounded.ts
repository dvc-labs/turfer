// Work that a visitor without a session can set off, such as hashing a
// password or a call to another service, runs a fixed number at a time,
// behind a short queue with a time limit. Whoever finds no place, or waits
// longer than the queue allows, is refused at once with Busy, before any of
// the work is done: a wave of requests then never piles up memory or time
// (accounts.md in turfer-ops, step 4.1). oneAtATime in limits.ts is no
// example: its queue has no end, which only a session in front of it makes
// safe.

export class Busy extends Error {
  constructor() {
    super("Too busy now");
    this.name = "Busy";
  }
}

export interface Bounds {
  // How many run at once.
  atOnce: number;
  // How many may wait for a place, besides those that run.
  waiting: number;
  // How long one may wait for a place, in milliseconds.
  waitMs: number;
}

export interface Bounded {
  run<T>(task: () => Promise<T>): Promise<T>;
  // A place for work that ends later than a task can say, such as reading
  // the body of an answer: the way out frees it, once, whenever it is called.
  // A caller that stops while it waits leaves the queue at once, and its
  // waiting place goes to the next one.
  enter(signal?: AbortSignal): Promise<() => void>;
  // How many run and how many wait, now.
  load(): { running: number; waiting: number };
}

export function bounded({ atOnce, waiting: mostWaiting, waitMs }: Bounds): Bounded {
  let running = 0;
  // Each waiting one, as the way to give it the place.
  const queue: (() => void)[] = [];

  // A place that comes free goes to the first one waiting, or is free again.
  const handOn = () => {
    const next = queue.shift();
    if (next) next();
    else running--;
  };

  const place = (signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      // Out of the queue, by its time limit or because the caller stopped.
      const out = (reason: Error) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stopped);
        const at = queue.indexOf(take);
        if (at >= 0) queue.splice(at, 1);
        reject(reason);
      };
      const stopped = () => out(signal?.reason instanceof Error ? signal.reason : new Error("Stopped while it waited"));
      // Given the place: a stop that comes later is the caller's to handle,
      // with the place it won (outgoing.ts frees it).
      const take = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stopped);
        resolve();
      };
      const timer = setTimeout(() => out(new Busy()), waitMs);
      queue.push(take);
      signal?.addEventListener("abort", stopped, { once: true });
    });

  async function enter(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (running < atOnce) running++;
    else if (queue.length >= mostWaiting) throw new Busy();
    // The place of the one that ends passes straight to this one.
    else await place(signal);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      handOn();
    };
  }

  return {
    load: () => ({ running, waiting: queue.length }),
    enter,
    async run(task) {
      const leave = await enter();
      try {
        return await task();
      } finally {
        leave();
      }
    },
  };
}

// The one clock of the server. A ride takes its day and hour as on the clock
// in Brussels; a server timestamp is stored in UTC. Code asks a Clock for the
// time instead of the system, so that a test can set it, for example to the
// night the clocks change.
export const timeZone = "Europe/Brussels";

export interface Clock {
  now(): Temporal.Instant;
}

export const systemClock: Clock = { now: () => Temporal.Now.instant() };

export class TestClock implements Clock {
  #current: Temporal.Instant;

  constructor(start: string) {
    this.#current = Temporal.Instant.from(start);
  }

  now(): Temporal.Instant {
    return this.#current;
  }

  set(instant: string): void {
    this.#current = Temporal.Instant.from(instant);
  }

  // In real time: an hour on the night the clocks go forward still moves the
  // Brussels clock from 01:30 to 03:30.
  advance(duration: Temporal.DurationLike): void {
    this.#current = this.#current.add(duration);
  }
}

const inBrussels = (clock: Clock) => clock.now().toZonedDateTimeISO(timeZone);

// Today in Brussels, such as 2027-03-28.
export function brusselsDay(clock: Clock): string {
  return inBrussels(clock).toPlainDate().toString();
}

// The time on the clock in Brussels, in hours and minutes, such as 03:00.
export function brusselsTime(clock: Clock): string {
  return inBrussels(clock).toPlainTime().toString({ smallestUnit: "minute" });
}

// For a timestamptz column, which Postgres keeps in UTC.
export function utcTimestamp(clock: Clock): Date {
  return new Date(clock.now().epochMilliseconds);
}

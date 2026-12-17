// One clock for the whole server: rides take their day and hour as on the
// clock in Brussels, server timestamps are UTC, and tests set the time.
import { describe, expect, it } from "vitest";
import { brusselsDay, brusselsTime, systemClock, TestClock, timeZone, utcTimestamp } from "../apps/server/src/clock.ts";

const at = (instant: string) => new TestClock(instant);

describe("the clock", () => {
  it("reads Brussels time", () => {
    expect(timeZone).toBe("Europe/Brussels");
  });

  it.each([
    // Winter time, UTC+1: the day starts at 23:00 UTC.
    ["2026-12-31T22:59:00Z", "2026-12-31", "23:59"],
    ["2026-12-31T23:00:00Z", "2027-01-01", "00:00"],
    // The night of 28 March 2027 skips from 02:00 to 03:00.
    ["2027-03-27T23:30:00Z", "2027-03-28", "00:30"],
    ["2027-03-28T00:59:00Z", "2027-03-28", "01:59"],
    ["2027-03-28T01:00:00Z", "2027-03-28", "03:00"],
    // Summer time, UTC+2. A fixed offset of one hour would still say 28 March.
    ["2027-03-28T21:59:00Z", "2027-03-28", "23:59"],
    ["2027-03-28T22:30:00Z", "2027-03-29", "00:30"],
    // The night of 31 October 2027 has 02:00 to 03:00 twice.
    ["2027-10-31T00:30:00Z", "2027-10-31", "02:30"],
    ["2027-10-31T01:30:00Z", "2027-10-31", "02:30"],
    ["2027-10-31T22:59:00Z", "2027-10-31", "23:59"],
    ["2027-10-31T23:00:00Z", "2027-11-01", "00:00"],
  ])("at %s gives the day %s and the hour %s", (instant, day, time) => {
    expect(brusselsDay(at(instant))).toBe(day);
    expect(brusselsTime(at(instant))).toBe(time);
  });

  it("can be set and moved on in a test, also across the change to summer time", () => {
    const clock = at("2027-03-28T00:30:00Z");
    expect(brusselsTime(clock)).toBe("01:30");

    clock.advance({ hours: 1 });
    expect(brusselsTime(clock)).toBe("03:30");

    clock.set("2027-03-29T06:00:00Z");
    expect(brusselsDay(clock)).toBe("2027-03-29");
  });

  it("gives server timestamps in UTC", () => {
    const stamp = utcTimestamp(at("2027-03-28T01:00:00Z"));

    expect(stamp).toBeInstanceOf(Date);
    expect(stamp.toISOString()).toBe("2027-03-28T01:00:00.000Z");
  });

  it("follows the real time outside tests", () => {
    expect(Math.abs(utcTimestamp(systemClock).getTime() - Date.now())).toBeLessThan(1000);
  });
});

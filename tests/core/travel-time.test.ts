// The travel time of a ride, from its planned times and its delays, as the
// clock in Brussels shows them. Every case below is how the artefact counts,
// except two. On the two nights a year the clocks change, Turfer counts real
// minutes. And delays that put the real arrival before the real departure
// make a ride that cannot be: Turfer gives it no travel time, where the
// artefact moved the arrival to the next day. One minute before is the
// rounding of the delays, and counts as the same minute.
import { describe, expect, it } from "vitest";
import { arrivesBeforeDeparture, mainDelay, travelMinutes } from "@turfer/core";

const ride = (
  departure: string | null,
  arrival: string | null,
  departureDelay: number | null = null,
  arrivalDelay: number | null = null,
  day = "2026-12-14",
) => ({
  service_date: day,
  planned_departure: departure,
  planned_arrival: arrival,
  departure_delay_min: departureDelay,
  arrival_delay_min: arrivalDelay,
});

describe("travel time", () => {
  it("counts the minutes from departure to arrival", () => {
    expect(travelMinutes(ride("07:42", "08:05"))).toBe(23);
    expect(travelMinutes(ride("07:42", "07:42"))).toBe(0);
  });

  it("takes an arrival earlier than the departure as after midnight", () => {
    expect(travelMinutes(ride("23:50", "00:20"))).toBe(30);
  });

  it("is unknown without both planned times", () => {
    expect(travelMinutes(ride(null, "08:05"))).toBeNull();
    expect(travelMinutes(ride("07:42", null))).toBeNull();
    expect(travelMinutes(ride(null, null, 3, 5))).toBeNull();
  });

  it("uses the real times only when both delays are known", () => {
    expect(travelMinutes(ride("07:42", "08:05", 3, 5))).toBe(25);
    expect(travelMinutes(ride("08:00", "08:20", -2, -1))).toBe(21);
    expect(travelMinutes(ride("07:42", "08:05", 3, null))).toBe(23);
    expect(travelMinutes(ride("07:42", "08:05", null, 5))).toBe(23);
  });

  it("follows the delays over midnight", () => {
    // Real: 00:05 to 00:32.
    expect(travelMinutes(ride("23:55", "00:20", 10, 12))).toBe(27);
    // Real: 00:05 to 00:13, though both were planned before midnight.
    expect(travelMinutes(ride("23:40", "23:58", 25, 15))).toBe(8);
  });

  // Turfer allows a delay of a whole day, the artefact at most four hours.
  it("keeps the day a delay of a whole day adds", () => {
    expect(travelMinutes(ride("08:00", "09:00", 0, 1440))).toBe(1500);
    expect(travelMinutes(ride("23:50", "00:20", 0, 1440))).toBe(1470);
    expect(travelMinutes(ride("08:00", "09:00", 1440, 1440))).toBe(60);
  });

  // A ride does not arrive before it leaves: such delays contradict the
  // times, and a travel time of nearly a day would top the statistics.
  it("gives no travel time when the delays put the arrival before the departure", () => {
    // Real: 10:02 to 10:00.
    expect(travelMinutes(ride("10:00", "10:00", 2, 0))).toBeNull();
    expect(travelMinutes(ride("10:00", "10:00", 0, -2))).toBeNull();
    expect(travelMinutes(ride("10:00", "10:10", 30, 0))).toBeNull();
    // Over midnight: real 00:30 to 00:20.
    expect(travelMinutes(ride("23:50", "00:20", 40, 0))).toBeNull();
    // Never a negative time, however far the delays pull apart.
    expect(travelMinutes(ride("08:00", "09:00", 1440, -1440))).toBeNull();
    // Leaving and arriving in the same real minute is a ride of 0 minutes.
    expect(travelMinutes(ride("10:00", "10:01", 1, 0))).toBe(0);
  });

  // Between two stops a ride can take less than a minute, and every delay is
  // rounded to whole minutes. Left at 23:30 one minute late and arrived at
  // 23:30 on time can be one ride of 59 seconds: the same minute, not an
  // arrival before the departure.
  it("takes an arrival one minute before the departure as the same minute", () => {
    expect(travelMinutes(ride("23:30", "23:30", 1, 0))).toBe(0);
    expect(travelMinutes(ride("23:30", "23:30", 0, -1))).toBe(0);
    expect(travelMinutes(ride("23:29", "23:30", 2, 0))).toBe(0);
  });

  it("counts real minutes on the nights the clocks change", () => {
    // 01:50 to 03:10 on the wall: 20 real minutes when the clock jumps
    // from 02:00 to 03:00, and 140 when it goes back from 03:00 to 02:00.
    expect(travelMinutes(ride("01:50", "03:10", null, null, "2027-03-28"))).toBe(20);
    expect(travelMinutes(ride("01:50", "03:10", null, null, "2027-10-31"))).toBe(140);
  });

  // 02:30 does not exist when the clock jumps from 02:00 to 03:00. Temporal
  // reads it as 03:30, after an arrival at 03:10: no travel time, and no
  // word about delays, as there are none.
  it("gives no travel time from an hour that does not exist", () => {
    expect(travelMinutes(ride("02:30", "03:10", null, null, "2027-03-28"))).toBeNull();
    expect(arrivesBeforeDeparture(ride("02:30", "03:10", null, null, "2027-03-28"))).toBe(false);
  });

  // A delay is minutes that pass, not minutes on the wall. On the night the
  // clocks jump from 02:00 to 03:00, 90 minutes after 01:50 is 04:20.
  it("adds a delay over the night the clocks go forward as minutes that pass", () => {
    const night = "2027-03-28";
    // Late at departure: from 04:20 to 04:30.
    expect(travelMinutes(ride("01:50", "04:30", 90, 0, night))).toBe(10);
    // Late at arrival: from 01:30 to 04:20.
    expect(travelMinutes(ride("01:30", "01:50", 0, 90, night))).toBe(110);
    // Early at departure: 30 minutes before 03:10 is 01:40, so from 01:40 to 03:40.
    expect(travelMinutes(ride("03:10", "03:40", -30, 0, night))).toBe(60);
    // Early at arrival: 30 minutes before 03:20 is 01:50, so from 01:40 to 01:50.
    expect(travelMinutes(ride("01:40", "03:20", 0, -30, night))).toBe(10);
  });

  // On the night the clocks go back from 03:00 to 02:00, the hour from 02:00
  // to 03:00 comes twice: 90 minutes after 01:50 is 02:20 the second time.
  it("adds a delay over the night the clocks go back as minutes that pass", () => {
    const night = "2027-10-31";
    // Late at departure: from 02:20 the second time to 03:30.
    expect(travelMinutes(ride("01:50", "03:30", 90, 0, night))).toBe(70);
    // Late at arrival: from 01:30 to 02:20 the second time.
    expect(travelMinutes(ride("01:30", "01:50", 0, 90, night))).toBe(110);
    // Early at departure: 60 minutes before 03:10 is 02:10 the second time,
    // so from there to 03:30.
    expect(travelMinutes(ride("03:10", "03:30", -60, 0, night))).toBe(80);
    // Early at arrival: 60 minutes before 03:20 is 02:20 the second time, so
    // from 01:40 to there.
    expect(travelMinutes(ride("01:40", "03:20", 0, -60, night))).toBe(100);
  });

  // The night the clocks go back, the hour from 02:00 to 03:00 comes twice. A
  // ride that leaves at 02:50 and arrives at 02:10 arrives the second time
  // the clock shows 02:10, 20 minutes later. It was read as an arrival on
  // the next day: 1460 minutes, the longest ride in the statistics (review of
  // phase 3). A ride of over a day cannot be, so the arrival in the hour
  // that comes twice is its second time, and no form asks which.
  describe("in the hour that comes twice", () => {
    const night = "2027-10-31";

    it("takes an arrival earlier on the clock than the departure as the second time", () => {
      expect(travelMinutes(ride("02:50", "02:10", null, null, night))).toBe(20);
      expect(travelMinutes(ride("02:59", "02:00", null, null, night))).toBe(1);
      expect(travelMinutes(ride("02:01", "02:00", null, null, night))).toBe(59);
      // Left before the hour that comes twice, in the last minute of summer
      // time as well: nothing to choose, the first time.
      expect(travelMinutes(ride("01:50", "02:10", null, null, night))).toBe(20);
      expect(travelMinutes(ride("02:10", "02:50", null, null, night))).toBe(40);
      expect(arrivesBeforeDeparture(ride("02:50", "02:10", null, null, night))).toBe(false);
    });

    it("adds the delays to those two times as minutes that pass", () => {
      // Left 5 late at 02:55 the first time, arrived 10 late at 02:20 the second.
      expect(travelMinutes(ride("02:50", "02:10", 5, 10, night))).toBe(25);
      // Left 30 late: 03:20 on the wall is 02:20 the second time, after the
      // planned arrival at 02:10 the second time. Such a ride cannot be.
      expect(travelMinutes(ride("02:50", "02:10", 30, 0, night))).toBeNull();
      expect(arrivesBeforeDeparture(ride("02:50", "02:10", 30, 0, night))).toBe(true);
    });

    it("still takes the next day where the second time is no later than the departure", () => {
      // Left at 03:10, after the clock went back: 02:10 has passed twice.
      expect(travelMinutes(ride("03:10", "02:10", null, null, night))).toBe(23 * 60);
      // Left the evening before: 02:10 is on the next day, and its first time.
      expect(travelMinutes(ride("23:50", "02:10", null, null, "2027-10-30"))).toBe(140);
      // An arrival outside the hour that comes twice.
      expect(travelMinutes(ride("02:50", "01:10", null, null, night))).toBe(22 * 60 + 20 + 60);
    });

    it("changes nothing on any other night", () => {
      // An ordinary night: the next day.
      expect(travelMinutes(ride("02:50", "02:10", null, null, "2027-10-30"))).toBe(23 * 60 + 20);
      // The day after the clocks went back.
      expect(travelMinutes(ride("02:50", "02:10", null, null, "2027-11-01"))).toBe(23 * 60 + 20);
      // The night the clocks go forward, where 02:10 does not exist: Temporal
      // reads the departure as 03:50 and the arrival of the next day as 02:10.
      expect(travelMinutes(ride("02:50", "02:10", null, null, "2027-03-28"))).toBe(22 * 60 + 20);
      // And where only the arrival does not exist.
      expect(travelMinutes(ride("03:10", "02:30", null, null, "2027-03-28"))).toBe(23 * 60 + 20);
    });
  });

  // Which comes first is a matter of the minutes that pass, not of the wall.
  it("orders the real departure and arrival by the minutes that pass, not by the wall", () => {
    // 02:10 the second time is earlier on the wall than 02:50 the first time,
    // yet 20 minutes after it: a ride of 20 minutes.
    expect(travelMinutes(ride("02:30", "03:10", 20, -60, "2027-10-31"))).toBe(20);
    // 30 minutes after 01:50 is 03:20 when the clock jumps to 03:00: after
    // an arrival at 03:10, though 02:20 on the wall would be before it.
    expect(travelMinutes(ride("01:50", "03:10", 30, 0, "2027-03-28"))).toBeNull();
  });

  // A delay of a whole day is 1440 minutes that pass: 25 hours on the wall
  // when the clocks go forward that night, and 23 when they go back.
  it("keeps the day a delay adds over the night the clocks change", () => {
    // From 08:00 to 10:00 the next day: 1440 minutes late and 60 on the way.
    expect(travelMinutes(ride("08:00", "09:00", 0, 1440, "2027-03-27"))).toBe(1500);
    // From 08:00 to 08:00 the next day: the same 1500 minutes.
    expect(travelMinutes(ride("08:00", "09:00", 0, 1440, "2027-10-30"))).toBe(1500);
  });

  it("reads a time with seconds, as Postgres gives it", () => {
    expect(travelMinutes(ride("07:42:00", "08:05:00"))).toBe(23);
  });
});

// The form tells why a ride has no travel time: no times yet, or delays that
// put the arrival before the departure.
describe("an arrival before the departure", () => {
  it("is there when the real arrival falls before the real departure", () => {
    expect(arrivesBeforeDeparture(ride("10:00", "10:00", 2, 0))).toBe(true);
    expect(arrivesBeforeDeparture(ride("01:50", "03:10", 30, 0, "2027-03-28"))).toBe(true);
  });

  it("is not there for a ride that leaves first, or arrives in the same minute", () => {
    expect(arrivesBeforeDeparture(ride("10:00", "10:10", 3, 5))).toBe(false);
    expect(arrivesBeforeDeparture(ride("10:00", "10:01", 1, 0))).toBe(false);
    // One minute before is the rounding of the delays.
    expect(arrivesBeforeDeparture(ride("23:30", "23:30", 1, 0))).toBe(false);
    expect(arrivesBeforeDeparture(ride("02:30", "03:10", 20, -60, "2027-10-31"))).toBe(false);
  });

  // Without both delays the planned times count, and an earlier planned
  // arrival is after midnight; without both planned times nothing is known.
  it("is not there without both delays or both planned times", () => {
    expect(arrivesBeforeDeparture(ride("23:50", "00:20"))).toBe(false);
    expect(arrivesBeforeDeparture(ride("10:00", "10:00", 1, null))).toBe(false);
    expect(arrivesBeforeDeparture(ride(null, "10:00", 1, 0))).toBe(false);
  });
});

describe("delay of a ride", () => {
  // The delay at arrival has gathered everything on the way, so it counts
  // first: +1 at departure and -1 at arrival is a ride on time.
  it("is the delay at arrival, else the one at departure", () => {
    expect(mainDelay(ride("07:42", "08:05", 1, -1))).toBe(-1);
    expect(mainDelay(ride("07:42", "08:05", 4, null))).toBe(4);
    expect(mainDelay(ride("07:42", "08:05", null, 0))).toBe(0);
  });

  // Empty is unknown, never on time.
  it("is unknown when neither is filled in", () => {
    expect(mainDelay(ride("07:42", "08:05"))).toBeNull();
  });
});

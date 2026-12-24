// The travel time of a ride, from its planned times and its delays, as the
// clock in Brussels shows them. Every case below is how the artefact counts,
// except the two nights a year the clocks change: there Turfer counts real
// minutes.
import { describe, expect, it } from "vitest";
import { mainDelay, travelMinutes } from "@turfer/core";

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
    // Never a negative time, however far the delays pull apart.
    expect(travelMinutes(ride("08:00", "09:00", 1440, -1440))).toBe(60);
  });

  it("takes a real arrival before the real departure as the next day, as the artefact does", () => {
    expect(travelMinutes(ride("10:00", "10:10", 30, 0))).toBe(1420);
  });

  it("counts real minutes on the nights the clocks change", () => {
    // 01:50 to 03:10 on the wall: 20 real minutes when the clock jumps
    // from 02:00 to 03:00, and 140 when it goes back from 03:00 to 02:00.
    expect(travelMinutes(ride("01:50", "03:10", null, null, "2027-03-28"))).toBe(20);
    expect(travelMinutes(ride("01:50", "03:10", null, null, "2027-10-31"))).toBe(140);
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

  // 02:10 the second time is earlier on the wall than 02:50 the first time,
  // yet 20 minutes after it: the arrival stays on the same day.
  it("orders the real departure and arrival by the minutes that pass, not by the wall", () => {
    expect(travelMinutes(ride("02:30", "03:10", 20, -60, "2027-10-31"))).toBe(20);
  });

  // A delay of a whole day is 1440 minutes that pass, so 25 hours on the wall
  // when the clocks go forward that night. A real arrival before the real
  // departure is on the next day on the wall, which that night is 23 hours
  // later, not 24.
  it("keeps the day a delay adds over the night the clocks change", () => {
    // From 08:00 to 10:00 the next day: 1440 minutes late and 60 on the way.
    expect(travelMinutes(ride("08:00", "09:00", 0, 1440, "2027-03-27"))).toBe(1500);
    // From 10:30 to 10:10 the next day: 23 hours less 20 minutes.
    expect(travelMinutes(ride("10:00", "10:10", 30, 0, "2027-03-27"))).toBe(1360);
    // And 25 hours less 20 minutes when the clocks go back.
    expect(travelMinutes(ride("10:00", "10:10", 30, 0, "2027-10-30"))).toBe(1480);
  });

  it("reads a time with seconds, as Postgres gives it", () => {
    expect(travelMinutes(ride("07:42:00", "08:05:00"))).toBe(23);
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

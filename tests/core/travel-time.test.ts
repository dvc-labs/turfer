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

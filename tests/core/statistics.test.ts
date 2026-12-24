// Statistics and records over a list of rides, as the statistics screen of
// the artefact counts them. Every boarding is a ride: Turfer never merges
// two boardings, not even a transfer within the hour.
import { describe, expect, it } from "vitest";
import { punctuality, rideStatistics, ridesByMode, type StatRide } from "@turfer/core";

let next = 0;
const ride = (over: Partial<StatRide> = {}): StatRide => ({
  id: `r${String(++next).padStart(3, "0")}`,
  service_date: "2026-12-14",
  line_id: "line-3",
  from_stop_id: "stop-a",
  to_stop_id: "stop-b",
  planned_departure: null,
  planned_arrival: null,
  departure_delay_min: null,
  arrival_delay_min: null,
  distance_m: null,
  ...over,
});

describe("statistics", () => {
  it("are empty without rides", () => {
    const stats = rideStatistics([]);

    expect(stats.rides).toBe(0);
    expect(stats.time).toEqual({ rides: 0, minutes: 0, averageMinutes: null });
    expect(stats.distance).toEqual({ rides: 0, meters: 0, averageMeters: null });
    expect(stats.speed).toEqual({ minutes: 0, meters: 0, kmPerHour: null });
    expect(stats.longest).toBeNull();
    expect(stats.farthest).toBeNull();
    expect(stats.delay).toEqual({
      known: 0,
      late: 0,
      onTime: 0,
      onTimeShare: null,
      lateMinutes: 0,
      averageLateMinutes: null,
      averageDelayMinutes: null,
      worst: null,
    });
    expect(stats.lines).toEqual([]);
    expect(stats.stops).toEqual([]);
    expect(stats.days).toEqual([]);
  });

  it("count every boarding as a ride, also a transfer within the hour", () => {
    const stats = rideStatistics([
      ride({ planned_departure: "15:10", line_id: "line-19" }),
      ride({ planned_departure: "15:25", line_id: "line-5a" }),
      ride({ planned_departure: "15:41", line_id: "line-70" }),
    ]);

    expect(stats.rides).toBe(3);
    expect(stats.days).toEqual([{ day: "2026-12-14", rides: 3 }]);
  });

  it("add up time and distance only over the rides that have them", () => {
    const stats = rideStatistics([
      ride({ planned_departure: "07:42", planned_arrival: "08:05", distance_m: 6800 }),
      ride({ planned_departure: "17:05", planned_arrival: "17:30" }),
      ride({ distance_m: 5150 }),
      ride(),
    ]);

    expect(stats.rides).toBe(4);
    expect(stats.time).toEqual({ rides: 2, minutes: 48, averageMinutes: 24 });
    expect(stats.distance).toEqual({ rides: 2, meters: 11_950, averageMeters: 5975 });
  });

  // A speed needs both, and a ride of zero minutes has none.
  it("measure the speed over rides with both a time and a distance", () => {
    const stats = rideStatistics([
      ride({ planned_departure: "10:00", planned_arrival: "10:30", distance_m: 12_000 }),
      ride({ planned_departure: "11:00", planned_arrival: "11:30" }),
      ride({ distance_m: 9000 }),
      ride({ planned_departure: "12:00", planned_arrival: "12:00", distance_m: 400 }),
    ]);

    expect(stats.speed).toEqual({ minutes: 30, meters: 12_000, kmPerHour: 24 });
  });

  it("keep the longest ride and the farthest, the first one on a tie", () => {
    const rides = [
      ride({ planned_departure: "07:00", planned_arrival: "07:48", distance_m: 11_900 }),
      ride({ planned_departure: "09:00", planned_arrival: "09:48", distance_m: 11_900 }),
      ride({ planned_departure: "10:00", planned_arrival: "10:20", distance_m: 3000 }),
    ];
    const stats = rideStatistics(rides);

    expect(stats.longest).toEqual({ rideId: rides[0]?.id, minutes: 48 });
    expect(stats.farthest).toEqual({ rideId: rides[0]?.id, meters: 11_900 });
  });

  // Delays that put the arrival before the departure give a ride no travel
  // time. The artefact made it last until the next day, and then it was the
  // longest ride by far.
  it("leave a ride that arrives before it leaves out of the time and the longest ride", () => {
    const rides = [
      ride({ planned_departure: "07:00", planned_arrival: "07:48" }),
      ride({ planned_departure: "10:00", planned_arrival: "10:00", departure_delay_min: 2, arrival_delay_min: 0 }),
    ];
    const stats = rideStatistics(rides);

    expect(stats.time).toEqual({ rides: 1, minutes: 48, averageMinutes: 48 });
    expect(stats.longest).toEqual({ rideId: rides[0]?.id, minutes: 48 });
  });

  // Early and zero count as on time. Only delays above zero add up.
  it("count delays: late is above zero, empty is unknown", () => {
    const rides = [
      ride({ arrival_delay_min: 4 }),
      ride({ departure_delay_min: 7 }),
      ride({ departure_delay_min: 6, arrival_delay_min: 0 }),
      ride({ arrival_delay_min: -2 }),
      ride({ arrival_delay_min: 7 }),
      ride(),
    ];
    const stats = rideStatistics(rides);

    expect(stats.delay).toEqual({
      known: 5,
      late: 3,
      onTime: 2,
      onTimeShare: 2 / 5,
      lateMinutes: 18,
      averageLateMinutes: 6,
      averageDelayMinutes: 18 / 5,
      worst: { rideId: rides[1]?.id, minutes: 7 },
    });
  });

  it("show no late minutes when nothing was late", () => {
    const stats = rideStatistics([ride({ arrival_delay_min: 0 }), ride({ arrival_delay_min: -1 })]);

    expect(stats.delay.onTimeShare).toBe(1);
    expect(stats.delay.averageLateMinutes).toBeNull();
    expect(stats.delay.averageDelayMinutes).toBe(0);
    expect(stats.delay.worst).toBeNull();
  });

  it("rank lines by rides, the one taken first on a tie", () => {
    const stats = rideStatistics([
      ride({ service_date: "2026-12-15", line_id: "line-3" }),
      ride({ service_date: "2026-12-14", planned_departure: "08:00", line_id: "line-19" }),
      ride({ service_date: "2026-12-14", planned_departure: "09:00", line_id: "line-3" }),
      ride({ service_date: "2026-12-16", line_id: "line-19" }),
      ride({ service_date: "2026-12-16", line_id: "line-5a" }),
    ]);

    expect(stats.lines.map((line) => [line.lineId, line.rides])).toEqual([
      ["line-19", 2],
      ["line-3", 2],
      ["line-5a", 1],
    ]);
  });

  it("count a stop at both ends of a ride, the first one seen first on a tie", () => {
    const stats = rideStatistics([
      ride({ planned_departure: "08:00", from_stop_id: "market", to_stop_id: "station" }),
      ride({ planned_departure: "17:00", from_stop_id: "station", to_stop_id: "park" }),
    ]);

    expect(stats.stops).toEqual([
      { stopId: "station", visits: 2 },
      { stopId: "market", visits: 1 },
      { stopId: "park", visits: 1 },
    ]);
  });

  it("give the same answer in any order", () => {
    const rides = [
      ride({ service_date: "2026-12-16", planned_departure: "08:00", line_id: "line-7", arrival_delay_min: 3 }),
      ride({ service_date: "2026-12-14", planned_departure: "09:00", planned_arrival: "09:30" }),
      ride({ service_date: "2026-12-14", planned_departure: "18:00", planned_arrival: "18:30", line_id: "line-7" }),
      ride({ service_date: "2026-12-15", from_stop_id: "park", to_stop_id: "stop-a" }),
    ];

    expect(rideStatistics([...rides].reverse())).toEqual(rideStatistics(rides));
  });

  it("count the rides per day, in order of the days", () => {
    const stats = rideStatistics([
      ride({ service_date: "2026-12-20" }),
      ride({ service_date: "2026-12-14" }),
      ride({ service_date: "2026-12-20" }),
    ]);

    expect(stats.days).toEqual([
      { day: "2026-12-14", rides: 1 },
      { day: "2026-12-20", rides: 2 },
    ]);
  });
});

// Every line is a bus or a tram from the moment it is made, so every ride
// knows which by its line.
describe("rides per mode", () => {
  const modes: Record<string, "bus" | "tram"> = { "line-3": "bus", "line-19": "bus", "line-t2": "tram" };
  const known = (lineId: string) => modes[lineId];

  it("counts the rides by the mode of their line", () => {
    const stats = rideStatistics([
      ride({ line_id: "line-3" }),
      ride({ line_id: "line-19" }),
      ride({ line_id: "line-3" }),
      ride({ line_id: "line-t2" }),
    ]);

    expect(ridesByMode(stats, known)).toEqual({ bus: 3, tram: 1 });
  });

  // A line the account no longer has says nothing about bus or tram.
  it("leaves out a ride whose line it does not know", () => {
    const stats = rideStatistics([ride({ line_id: "line-t2" }), ride({ line_id: "line-gone" })]);

    expect(ridesByMode(stats, known)).toEqual({ bus: 0, tram: 1 });
  });

  it("is zero for both without rides", () => {
    expect(ridesByMode(rideStatistics([]), known)).toEqual({ bus: 0, tram: 0 });
  });
});

describe("punctuality per line", () => {
  it("leaves out lines without a known delay", () => {
    const stats = rideStatistics([ride({ line_id: "line-3" }), ride({ line_id: "line-5", arrival_delay_min: 1 })]);

    expect(punctuality(stats).map((line) => line.lineId)).toEqual(["line-5"]);
  });

  // The worst share of late rides first; on a tie the line with more known
  // delays, then the line with more rides.
  it("puts the line late most often first", () => {
    const stats = rideStatistics([
      ...[2, 0, 0, 0].map((delay) => ride({ line_id: "line-3", arrival_delay_min: delay })),
      ...[1, 0].map((delay) => ride({ line_id: "line-5", arrival_delay_min: delay })),
      ...[3, 0, 0, 0, 0, 0, 0, 0].map((delay) => ride({ line_id: "line-7", arrival_delay_min: delay })),
      ...[4, 0].map((delay) => ride({ line_id: "line-9", arrival_delay_min: delay })),
    ]);

    expect(punctuality(stats).map((line) => [line.lineId, line.late, line.delayKnown])).toEqual([
      ["line-5", 1, 2],
      ["line-9", 1, 2],
      ["line-3", 1, 4],
      ["line-7", 1, 8],
    ]);
  });
});

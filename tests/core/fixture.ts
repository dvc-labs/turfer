// Made-up rides and passes for the golden test: no real ride and no real
// tariff. The rides are in the order Turfer reads them (day, departure, id),
// so the artefact saw them in the same order when the totals in golden.json
// were recorded. Stop names are invented and never translated.
import type { PassTerms, StatRide } from "@turfer/core";

type Row = [
  id: string,
  day: string,
  line: string,
  from: string,
  to: string,
  departure: string | null,
  arrival: string | null,
  departureDelay: number | null,
  arrivalDelay: number | null,
  km: number | null,
];

// Every case the statistics know: rides without times or distance, a delay
// without times, transfers within the hour, a ride of zero minutes, one after
// midnight, delays over midnight, two longest rides of the same length, and
// rides outside the pass. Each line has a different number of rides in the
// pass, so no tie decides the order of the lines.
export const rows: Row[] = [
  ["g01", "2026-12-02", "3", "Marktplein", "Station Zuid", "08:10", "08:31", null, 2, 6.8],
  ["g02", "2026-12-03", "19", "Station Zuid", "Haven", "17:20", "18:02", null, null, 11.9],
  ["g03", "2026-12-05", "3", "Marktplein", "Station Zuid", "09:12", "09:34", 1, 3, 6.8],
  ["g04", "2026-12-05", "3", "Station Zuid", "Marktplein", "17:05", "17:30", null, null, 6.8],
  ["g05", "2026-12-06", "5a", "Marktplein", "Park Oost", "14:20", "14:41", 0, -1, 5.15],
  ["g06", "2026-12-06", "19", "Park Oost", "Haven", "14:58", "15:40", 2, null, 9.35],
  ["g07", "2026-12-06", "70", "Haven", "Kerkplein", "15:52", "16:10", null, 4, 3.2],
  ["g08", "2026-12-07", "3", "Marktplein", "Station Zuid", null, null, null, null, 6.8],
  ["g09", "2026-12-08", "42", "Station Zuid", "Ziekenhuis", "07:45", "08:05", null, null, null],
  ["g10", "2026-12-08", "42", "Ziekenhuis", "Station Zuid", "16:30", "16:52", 5, 7, null],
  ["g11", "2026-12-09", "3", "Marktplein", "Station Zuid", "11:30", "11:52", -1, 0, 6.8],
  ["g12", "2026-12-10", "19", "Haven", "Park Oost", "08:00", "08:44", null, 12, 9.35],
  ["g13", "2026-12-11", "5a", "Park Oost", "Marktplein", "12:15", "12:36", null, null, 5.15],
  ["g14", "2026-12-12", "T2", "Universiteit", "Brug", "10:05", "10:05", null, null, 0.4],
  ["g15", "2026-12-12", "T2", "Brug", "Universiteit", "10:40", "10:47", 0, 0, 0.4],
  ["g16", "2026-12-13", "3", "Station Zuid", "Marktplein", "23:48", "00:14", null, null, 6.8],
  ["g17", "2026-12-15", "70", "Kerkplein", "Haven", "13:10", "13:28", 3, 2, 3.2],
  ["g18", "2026-12-16", "19", "Park Oost", "Haven", "07:02", "07:44", null, null, 9.35],
  ["g19", "2026-12-18", "5a", "Marktplein", "Park Oost", "18:40", "19:01", 4, 6, 5.15],
  ["g20", "2026-12-19", "3", "Marktplein", "Station Zuid", "09:00", "09:22", null, null, 6.8],
  ["g21", "2026-12-20", "42", "Station Zuid", "Ziekenhuis", "07:45", "08:09", 2, 4, 4.65],
  ["g22", "2026-12-21", "19", "Haven", "Molenwijk", "06:10", "07:25", null, 9, 18.45],
  ["g23", "2026-12-22", "3", "Station Zuid", "Marktplein", "17:15", "17:39", null, -2, 6.8],
  ["g24", "2026-12-23", "5a", "Park Oost", "Sportpark", "11:11", "11:33", null, null, 4.05],
  ["g25", "2026-12-24", "70", "Haven", "Kerkplein", "23:55", "00:20", 10, 12, 3.2],
  ["g26", "2026-12-27", "3", "Marktplein", "Station Zuid", "10:20", "10:42", 0, 1, 6.8],
  ["g27", "2026-12-28", "19", "Molenwijk", "Haven", "20:00", "21:15", null, null, 18.45],
  ["g28", "2026-12-30", "5a", "Sportpark", "Park Oost", null, null, 3, null, 4.05],
  ["g29", "2027-01-02", "19", "Haven", "Park Oost", "08:30", "09:14", null, null, 9.35],
  ["g30", "2027-01-03", "70", "Kerkplein", "Haven", null, null, null, null, null],
  ["g31", "2027-01-03", "3", "Station Zuid", "Marktplein", "16:00", "16:21", 2, 2, 6.8],
  ["g32", "2027-01-04", "19", "Haven", "Park Oost", "08:00", "08:44", null, null, 9.35],
  ["g33", "2027-01-05", "5a", "Park Oost", "Marktplein", "09:00", "09:21", null, null, 5.15],
];

export const lineId = (name: string) => `line-${name.toLowerCase()}`;
export const stopId = (name: string) => `stop-${name.toLowerCase().replaceAll(" ", "-")}`;

export const rides: StatRide[] = rows.map(([id, day, line, from, to, departure, arrival, departureDelay, arrivalDelay, km]) => ({
  id,
  service_date: day,
  line_id: lineId(line),
  from_stop_id: stopId(from),
  to_stop_id: stopId(to),
  planned_departure: departure,
  planned_arrival: arrival,
  departure_delay_min: departureDelay,
  arrival_delay_min: arrivalDelay,
  distance_m: km === null ? null : Math.round(km * 1000),
}));

// The day the statistics were recorded on: after the last ride, as Turfer
// takes no ride later than today.
export const today = "2027-01-05";

// Three passes with made-up prices. "basic" has a minimum before
// break-even and single tickets as a goal of their own; "cheap" pays for
// itself before its minimum; "even" costs exactly ten rides on the ride card,
// as much as ten single tickets.
export const passes = {
  basic: {
    first_day: "2026-12-05",
    last_day: "2027-01-03",
    price_cents: 2750,
    ride_card_cents: 1900,
    ride_card_rides: 8,
    single_cents: 290,
    minimum_rides: 8,
  },
  cheap: {
    first_day: "2026-12-05",
    last_day: "2027-01-03",
    price_cents: 1000,
    ride_card_cents: 2000,
    ride_card_rides: 10,
    single_cents: 250,
    minimum_rides: 10,
  },
  even: {
    first_day: "2026-12-05",
    last_day: "2027-01-03",
    price_cents: 2000,
    ride_card_cents: 2000,
    ride_card_rides: 10,
    single_cents: 200,
    minimum_rides: 5,
  },
} satisfies Record<string, PassTerms>;

// Passes where one ride reaches two goals, so that the cheer has to choose.
// Each pays for itself at 11 rides. "paidBackWithMinimum" has its minimum
// there too; "minimumWithCheaper" has it at 9, where the pass also gets
// cheaper than single tickets; "allAtOnce" has its minimum at 11 and single
// tickets at the price of a ride of the ride card, so every goal falls on one
// ride. Only their cheers are recorded: the payback screen has its three.
const reachedAtOnce = { first_day: "2026-12-05", last_day: "2027-01-03", price_cents: 2000, ride_card_cents: 2000, ride_card_rides: 10 };
export const passesAtOnce = {
  paidBackWithMinimum: { ...reachedAtOnce, single_cents: 250, minimum_rides: 11 },
  minimumWithCheaper: { ...reachedAtOnce, single_cents: 250, minimum_rides: 9 },
  allAtOnce: { ...reachedAtOnce, single_cents: 200, minimum_rides: 11 },
} satisfies Record<string, PassTerms>;

// The days of the pass, seen on different days.
export const daysSeenOn = ["2026-12-01", "2026-12-05", "2026-12-20", "2027-01-03", "2027-01-04"];
export const daysWithRides = [0, 4, 12, 20];

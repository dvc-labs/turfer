// A ride, as the API returns it and as a device writes it.
import { z } from "zod";
import { BaseVersion, ClockTime, Day, Uuid, plainText, withoutNul } from "./common.ts";
import { rule } from "./errors.ts";

// Turfer counts rides from 1 December 2026 (Brussels). A fixed line, not a
// setting: the database holds the same one as a CHECK constraint.
export const firstRideDay = "2026-12-01";

// Where a ride's distance comes from: the catalogue of De Lijn when it knows
// the distance between the two stops (step 5.1), which then wins, or what the
// Turfer typed. Never an estimate.
export const distanceSources = ["catalogue", "manual"] as const;

// A delay of at most a day, early or late, in minutes.
export const delayLimitMin = 1440;
const delay = z.int().min(-delayLimitMin).max(delayLimitMin);

// A remark, not a diary: short on purpose. It is stored encrypted.
export const RideNote = z.string().min(1).max(30);

// The number on the bus or tram, for those who note it.
export const VehicleNumber = z.string().min(1).max(20).refine(withoutNul);

// The longest ride, in metres: 1000 km. The ride form reads a distance up
// to it.
export const mostRideMetres = 1_000_000;

export const Ride = z.object({
  id: Uuid,
  service_date: Day,
  line_id: Uuid,
  route_id: Uuid.nullable(),
  from_stop_id: Uuid,
  to_stop_id: Uuid,
  planned_departure: ClockTime.nullable(),
  planned_arrival: ClockTime.nullable(),
  departure_delay_min: delay.nullable(),
  arrival_delay_min: delay.nullable(),
  // Metres, at most 1000 km.
  distance_m: z.int().positive().max(mostRideMetres).nullable(),
  distance_source: z.enum(distanceSources).nullable(),
  detour: z.boolean(),
  vehicle_number: VehicleNumber.nullable(),
  // Empty: a single ticket.
  wallet_item_id: Uuid.nullable(),
  note: RideNote.nullable(),
  // True when the database holds a note that the server cannot open: its key
  // version is no longer in NOTE_KEYS, or another environment sealed it. The
  // note is then null in the answer, and a write without a note keeps it.
  note_unreadable: z.boolean(),
  version: z.int(),
  deleted: z.boolean(),
});
export type Ride = z.infer<typeof Ride>;

// A write names the version it builds on: 0 for a new ride. A device with an
// older version gets version_conflict and never overwrites a newer ride. Where
// the distance comes from, and whether a note can be opened, is for the server
// to say.
export const RideWrite = Ride.omit({ id: true, version: true, deleted: true, distance_source: true, note_unreadable: true })
  .extend({
    service_date: Day.refine((day) => day >= firstRideDay, rule("ride_before_first_day")),
    // A note is sealed, so the database would keep a NUL in it; the export
    // could not hold it. Refused where it is written, with every other
    // control character and mark that turns text (plainText): a ride that is
    // read stays readable, whatever its note holds.
    note: RideNote.refine(plainText).nullable(),
    vehicle_number: VehicleNumber.refine(plainText).nullable(),
    base_version: BaseVersion,
  })
  .refine((ride) => ride.from_stop_id !== ride.to_stop_id, { path: ["to_stop_id"] });
export type RideWrite = z.infer<typeof RideWrite>;

// What a device writes of a ride: a write that holds the same as the ride
// changes nothing.
export const rideWriteFields = [
  "service_date",
  "line_id",
  "route_id",
  "from_stop_id",
  "to_stop_id",
  "planned_departure",
  "planned_arrival",
  "departure_delay_min",
  "arrival_delay_min",
  "distance_m",
  "detour",
  "vehicle_number",
  "wallet_item_id",
  "note",
] as const satisfies readonly (keyof RideWrite & keyof Ride)[];

export const sameRide = (ride: Ride, write: RideWrite): boolean => rideWriteFields.every((field) => ride[field] === write[field]);

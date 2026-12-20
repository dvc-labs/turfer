// A ride, as the API returns it and as a device writes it.
import { z } from "zod";
import { ClockTime, Day, Uuid } from "./common.ts";

export const Ride = z.object({
  id: Uuid,
  service_date: Day,
  line_id: Uuid,
  route_id: Uuid.nullable(),
  from_stop_id: Uuid,
  to_stop_id: Uuid,
  planned_departure: ClockTime.nullable(),
  planned_arrival: ClockTime.nullable(),
  departure_delay_min: z.int().min(-1440).max(1440).nullable(),
  arrival_delay_min: z.int().min(-1440).max(1440).nullable(),
  distance_m: z.int().positive().nullable(),
  detour: z.boolean(),
  wallet_item_id: Uuid.nullable(),
  note: z.string().max(2000).nullable(),
  version: z.int(),
  deleted: z.boolean(),
});
export type Ride = z.infer<typeof Ride>;

// A write names the version it builds on: 0 for a new ride. A device with an
// older version gets version_conflict and never overwrites a newer ride.
export const RideWrite = Ride.omit({ id: true, version: true, deleted: true }).extend({
  base_version: z.int().min(0),
});

export const Changes = z.object({ cursor: z.int(), rides: z.array(Ride) });

// A segment: what a Turfer typed about one pair of neighbouring stops, shared
// by every line that runs between them, in either direction.
import { z } from "zod";
import { BaseVersion, Uuid } from "./common.ts";

// The longest segment, in metres and seconds: 200 km and 4 hours. The fields
// of a segment read up to them.
export const mostSegmentMetres = 200_000;
export const mostSegmentSeconds = 14_400;

export const Segment = z.object({
  // The pair in its one order: see stopPair.
  stop_a_id: Uuid,
  stop_b_id: Uuid,
  // Metres, at most 200 km. Never an estimate.
  distance_m: z.int().positive().max(mostSegmentMetres).nullable(),
  // Seconds, at most 4 hours. 0 is less than a minute, as a timetable gives it.
  duration_s: z.int().min(0).max(mostSegmentSeconds).nullable(),
  version: z.int(),
  deleted: z.boolean(),
});
export type Segment = z.infer<typeof Segment>;

// A segment that knows nothing is no segment: wipe it instead.
export const SegmentWrite = Segment.omit({ stop_a_id: true, stop_b_id: true, version: true, deleted: true })
  .extend({ base_version: BaseVersion })
  .refine((segment) => segment.distance_m !== null || segment.duration_s !== null, { path: ["distance_m"] });
export type SegmentWrite = z.infer<typeof SegmentWrite>;

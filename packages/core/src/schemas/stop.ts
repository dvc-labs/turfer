// A stop a Turfer adds. Rides and routes point at its id, so a stop that gets
// another name has it everywhere at once. A name is never translated.
import { z } from "zod";
import { nameKey } from "../network/stops.ts";
import { BaseVersion, Uuid, withoutNul } from "./common.ts";

// With a letter or a digit in it: names are compared by those.
const name = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((value) => nameKey(value) !== "" && withoutNul(value));

export const Stop = z.object({
  id: Uuid,
  name,
  // Tells two stops with the same name apart.
  municipality: name.nullable(),
  version: z.int(),
  deleted: z.boolean(),
});
export type Stop = z.infer<typeof Stop>;

export const StopWrite = Stop.omit({ id: true, version: true, deleted: true }).extend({ base_version: BaseVersion });
export type StopWrite = z.infer<typeof StopWrite>;

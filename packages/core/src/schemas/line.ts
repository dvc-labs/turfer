// A line a Turfer adds: the number on the bus or tram, and which of the two
// it is. Lines of the catalogue follow in step 5.1.
import { z } from "zod";
import { BaseVersion, Uuid, withoutNul } from "./common.ts";

export const modes = ["bus", "tram"] as const;
export type Mode = (typeof modes)[number];

export const Line = z.object({
  id: Uuid,
  // As on the vehicle, for example 70a.
  public_number: z.string().trim().min(1).max(12).refine(withoutNul),
  mode: z.enum(modes),
  version: z.int(),
  deleted: z.boolean(),
});
export type Line = z.infer<typeof Line>;

export const LineWrite = Line.omit({ id: true, version: true, deleted: true }).extend({ base_version: BaseVersion });
export type LineWrite = z.infer<typeof LineWrite>;

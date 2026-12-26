// A line a Turfer adds: the number on the bus or tram, and which of the two
// it is. Lines of the catalogue follow in step 5.1.
import { z } from "zod";
import { BaseVersion, Uuid, plainText, withoutNul } from "./common.ts";

export const modes = ["bus", "tram"] as const;
export type Mode = (typeof modes)[number];

// As on the vehicle, for example 70a.
const publicNumber = z.string().trim().min(1).max(12).refine(withoutNul);

export const Line = z.object({
  id: Uuid,
  public_number: publicNumber,
  mode: z.enum(modes),
  version: z.int(),
  deleted: z.boolean(),
});
export type Line = z.infer<typeof Line>;

// A write holds no control character or mark that turns text (plainText).
export const LineWrite = Line.omit({ id: true, version: true, deleted: true }).extend({
  public_number: publicNumber.refine(plainText),
  base_version: BaseVersion,
});
export type LineWrite = z.infer<typeof LineWrite>;

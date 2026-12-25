// The colour a Turfer gives a line. One per line and account: a change or a
// wipe is kept on that line, never as a second colour.
import { z } from "zod";
import { BaseVersion, Uuid } from "./common.ts";

export const HexColor = z.string().regex(/^#[0-9A-F]{6}$/);

export const LineColor = z.object({
  line_id: Uuid,
  color: HexColor,
  version: z.int(),
  deleted: z.boolean(),
});
export type LineColor = z.infer<typeof LineColor>;

export const LineColorWrite = z.object({
  color: HexColor,
  base_version: BaseVersion,
});
export type LineColorWrite = z.infer<typeof LineColorWrite>;

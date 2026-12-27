// Everything a device has not seen yet: each write of an account takes the
// next number from one clock, so a device asks for what came after the last
// number it saw. Wiped rows come as tombstones (deleted: true).
import { z } from "zod";
import { Uuid } from "./common.ts";
import { LineColor } from "./line-color.ts";
import { Line } from "./line.ts";
import { Me } from "./me.ts";
import { Ride } from "./ride.ts";
import { Route } from "./route.ts";
import { Segment } from "./segment.ts";
import { Stop } from "./stop.ts";
import { ProfileAgeGroup } from "./tariff.ts";
import { WalletItem } from "./wallet.ts";

// A wiped row as a device hears of it: which row, its version, and that it
// is wiped, and nothing of what it held. Wiping then wipes: a note or the
// name of a stop does not go to every device again with each full sync. A
// device that wiped a row and wants it back (undo) writes it from the row it
// had. The answer to a wipe is the same tombstone.
export const Tombstone = z.object({ id: Uuid, version: z.int(), deleted: z.literal(true) });
export type Tombstone = z.infer<typeof Tombstone>;
// A segment is known by its pair of stops, a colour by its line.
export const SegmentTombstone = z.object({ stop_a_id: Uuid, stop_b_id: Uuid, version: z.int(), deleted: z.literal(true) });
export type SegmentTombstone = z.infer<typeof SegmentTombstone>;
export const LineColorTombstone = z.object({ line_id: Uuid, version: z.int(), deleted: z.literal(true) });
export type LineColorTombstone = z.infer<typeof LineColorTombstone>;
// The answer to the wipe of a stop: its tombstone, and the tombstones of the
// segments the same wipe took along, which only the server knows. An undo
// brings back those and no other, on these versions (Beslissingen
// 2026-12-27). Each is still only a tombstone: nothing of what it held.
export const StopWipe = Tombstone.extend({ segments: z.array(SegmentTombstone) });
export type StopWipe = z.infer<typeof StopWipe>;

// A row that is not wiped, or the tombstone of one that is: a wiped row
// never passes as a live one.
const live = { deleted: z.literal(false) };

export const Changes = z.object({
  cursor: z.int(),
  // Empty when the settings did not change.
  me: Me.nullable(),
  rides: z.array(z.union([Ride.extend(live), Tombstone])),
  line_colors: z.array(z.union([LineColor.extend(live), LineColorTombstone])),
  // A wiped pass that a ride still names comes whole, as the ride shows it;
  // any other as a tombstone.
  wallet: z.array(z.union([WalletItem, Tombstone])),
  // The Turfer's own, without the catalogue.
  lines: z.array(z.union([Line.extend(live), Tombstone])),
  stops: z.array(z.union([Stop.extend(live), Tombstone])),
  routes: z.array(z.union([Route.extend(live), Tombstone])),
  segments: z.array(z.union([Segment.extend(live), SegmentTombstone])),
  // The age groups the Turfer chose, each from a day on: the tariff of a
  // ride follows the group of its day.
  age_groups: z.array(z.union([ProfileAgeGroup.extend(live), Tombstone])),
});
export type Changes = z.infer<typeof Changes>;

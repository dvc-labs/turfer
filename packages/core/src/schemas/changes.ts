// Everything a device has not seen yet: each write of an account takes the
// next number from one clock, so a device asks for what came after the last
// number it saw. Wiped rows come as tombstones (deleted: true).
import { z } from "zod";
// Sets zod to jitless before this module makes a schema (core-schemas.test.ts).
import "./common.ts";
import { LineColor } from "./line-color.ts";
import { Line } from "./line.ts";
import { Me } from "./me.ts";
import { Ride } from "./ride.ts";
import { Route } from "./route.ts";
import { Segment } from "./segment.ts";
import { Stop } from "./stop.ts";
import { ProfileAgeGroup } from "./tariff.ts";
import { WalletItem } from "./wallet.ts";

export const Changes = z.object({
  cursor: z.int(),
  // Empty when the settings did not change.
  me: Me.nullable(),
  rides: z.array(Ride),
  line_colors: z.array(LineColor),
  wallet: z.array(WalletItem),
  // The Turfer's own, without the catalogue.
  lines: z.array(Line),
  stops: z.array(Stop),
  routes: z.array(Route),
  segments: z.array(Segment),
  // The age groups the Turfer chose, each from a day on: the tariff of a
  // ride follows the group of its day.
  age_groups: z.array(ProfileAgeGroup),
});
export type Changes = z.infer<typeof Changes>;

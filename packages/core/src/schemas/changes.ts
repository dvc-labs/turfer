// Everything a device has not seen yet: each write of an account takes the
// next number from one clock, so a device asks for what came after the last
// number it saw. Wiped rows come as tombstones (deleted: true).
import { z } from "zod";
import { LineColor } from "./line-color.ts";
import { Me } from "./me.ts";
import { Ride } from "./ride.ts";
import { WalletItem } from "./wallet.ts";

export const Changes = z.object({
  cursor: z.int(),
  // Empty when the settings did not change.
  me: Me.nullable(),
  rides: z.array(Ride),
  line_colors: z.array(LineColor),
  wallet: z.array(WalletItem),
});
export type Changes = z.infer<typeof Changes>;

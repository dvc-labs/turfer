// The wallet: the travel products of an account. A ride without a product is
// a single ticket, so the single ticket needs no item. For now a Turfer adds
// passes of their own, as in the prototype: a name, a price, its first and
// last day, and a goal in rides. The prices it is compared with come from the
// tariffs (step 3.6), never from the pass.
import { z } from "zod";
import { BaseVersion, Day, Uuid, plainText, withoutNul } from "./common.ts";

const name = z.string().min(1).max(60).refine(withoutNul);

export const WalletItem = z.object({
  id: Uuid,
  kind: z.literal("own"),
  name,
  // Whole cents, at most 10,000 euros.
  price_cents: z.int().min(0).max(1_000_000),
  first_day: Day,
  last_day: Day,
  minimum_rides: z.int().min(1).max(40),
  version: z.int(),
  deleted: z.boolean(),
});
export type WalletItem = z.infer<typeof WalletItem>;

// A write holds no control character or mark that turns text (plainText).
export const WalletItemWrite = WalletItem.omit({ id: true, kind: true, version: true, deleted: true })
  .extend({ name: name.refine(plainText), base_version: BaseVersion })
  .refine((item) => item.last_day >= item.first_day, { path: ["last_day"] });
export type WalletItemWrite = z.infer<typeof WalletItemWrite>;

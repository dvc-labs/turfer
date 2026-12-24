// The tariff module, as the API gives it: age groups, products and their
// prices from a day on. Shared data, written only by the admin (step 5.8);
// not one price is in the code. The age group a Turfer chose is theirs, and
// travels with the rest of the account in /v1/changes.
import { z } from "zod";
import { Day, Uuid } from "./common.ts";

const Code = z.string().regex(/^[a-z0-9_]+$/);

export const productKinds = ["single", "ride_card", "period", "promo"] as const;

export const AgeGroupInfo = z.object({
  code: Code,
  min_age: z.int().min(0).nullable(),
  max_age: z.int().min(0).nullable(),
  sort_order: z.int(),
});

export const Product = z.object({
  code: Code,
  kind: z.enum(productKinds),
  rides: z.int().positive().nullable(),
  period_months: z.union([z.literal(1), z.literal(3), z.literal(12)]).nullable(),
});
export type Product = z.infer<typeof Product>;

// A price from valid_from on, up to the day valid_until, which it no longer
// covers. A price increase is a new tariff; the old one stays for older rides.
export const Tariff = z.object({
  product_code: Code,
  age_group_code: Code,
  price_cents: z.int().min(0),
  valid_from: Day,
  valid_until: Day.nullable(),
});
export type Tariff = z.infer<typeof Tariff>;

export const Tariffs = z.object({
  age_groups: z.array(AgeGroupInfo),
  products: z.array(Product),
  tariffs: z.array(Tariff),
});
export type Tariffs = z.infer<typeof Tariffs>;

// The age group a profile chose from a day on. No birth date is kept.
export const ProfileAgeGroup = z.object({
  id: Uuid,
  age_group_code: Code,
  valid_from: Day,
  version: z.int(),
  deleted: z.boolean(),
});
export type ProfileAgeGroup = z.infer<typeof ProfileAgeGroup>;

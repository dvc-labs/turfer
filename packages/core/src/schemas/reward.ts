// A reward is data in the database: a name and an explanation per language,
// and a condition that is one rule type with its parameters. The code knows
// the rule types, never a reward: a new reward of a known type needs no code
// and no rollout (the admin screen follows in step 6.10); a new rule type
// does need code, here and in rewardEarned.
import { z } from "zod";
import { Uuid } from "./common.ts";
import { Translated } from "./translated.ts";

const count = (max: number) => z.int().min(1).max(max);

// The milestones of a pass in the wallet, as on the payback screen.
export const passMilestones = ["minimum", "cheaper_than_single", "paid_back", "bonus"] as const;

export const RewardRule = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ride_count"), rides: count(100_000) }),
  z.strictObject({ type: z.literal("distinct_lines"), lines: count(10_000) }),
  z.strictObject({ type: z.literal("rides_one_day"), rides: count(100) }),
  z.strictObject({ type: z.literal("weekend_ride") }),
  z.strictObject({ type: z.literal("ride_minutes"), minutes: count(1440) }),
  // Boarding again within so many minutes of the boarding before. Both
  // rides count as rides: Turfer merges no boardings.
  z.strictObject({ type: z.literal("transfer"), within_minutes: count(1440) }),
  z.strictObject({ type: z.literal("pass_milestone"), milestone: z.enum(passMilestones) }),
]);
export type RewardRule = z.infer<typeof RewardRule>;

export const Reward = z.object({
  id: Uuid,
  code: z.string().regex(/^[a-z0-9_]+$/),
  name: Translated,
  explanation: Translated.nullable(),
  rule: RewardRule,
  sort_order: z.int(),
});
export type Reward = z.infer<typeof Reward>;

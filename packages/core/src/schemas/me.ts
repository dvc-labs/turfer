// The settings of the signed-in Turfer. The theme lives in the account, so
// that it is the same on every device once signed in.
import { z } from "zod";
import { BaseVersion, Locale, ThemeChoice } from "./common.ts";

export const Me = z.object({
  locale: Locale,
  theme: ThemeChoice,
  share_dashboard: z.boolean(),
  version: z.int(),
});
export type Me = z.infer<typeof Me>;

// A change names the version it builds on, as every write does.
export const MeWrite = z.object({
  theme: ThemeChoice,
  base_version: BaseVersion,
});
export type MeWrite = z.infer<typeof MeWrite>;

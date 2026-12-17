// The settings of the signed-in Turfer.
import { z } from "zod";
import { Locale, ThemeChoice } from "./common.ts";

export const Me = z.object({
  locale: Locale,
  theme: ThemeChoice,
  share_dashboard: z.boolean(),
});

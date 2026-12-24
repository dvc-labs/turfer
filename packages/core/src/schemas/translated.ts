// Text that the admin writes in the database, per language: the name and the
// explanation of a reward now, and later the FAQ, the notice banner and the
// tariffs. Dutch is always there and shows where a language has none of its
// own. The words of the screens themselves stay in the translation files.
// The database holds the same rule as a check on each such column.
import { z } from "zod";
import type { Locale } from "./common.ts";

const words = z.string().min(1).max(2000);

export const Translated = z.strictObject({
  nl: words,
  fr: words.optional(),
  de: words.optional(),
  en: words.optional(),
});
export type Translated = z.infer<typeof Translated>;

export const inLanguage = (text: Translated, locale: Locale): string => text[locale] ?? text.nl;

// Building blocks of the other schemas.
import { z } from "zod";

// zod would otherwise try new Function to speed up parsing. The Content
// Security Policy forbids that, as it should: it is how injected code runs.
// Set once here, where every schema comes from, for browser and server alike.
z.config({ jitless: true });

// In small letters, as Postgres writes an id: an id typed in capitals is the
// same id, also where two are compared as text.
export const Uuid = z.uuid().toLowerCase();

// A ride's day and times are as on the clock in Brussels: 2026-12-14 and
// 07:42. Nothing to convert, so nothing can shift. The first day there is,
// is in the year 1: a calendar has no year 0000, and Postgres keeps none.
export const firstDay = "0001-01-01";
export const Day = z.iso.date().refine((day) => day >= firstDay);

// A version of a row, or the cursor of an account, as a client names it: a
// whole number that fits the integer column that holds it. A larger number
// is no version at all, and failed in the database instead of being refused.
export const maxVersion = 2_147_483_647;
export const BaseVersion = z.int().min(0).max(maxVersion);

// Text as a client writes it holds no NUL: Postgres keeps none in a text,
// and the export format refuses it.
export const withoutNul = (text: string): boolean => !text.includes("\u0000");

// Free text as a client writes it: no control character but a tab and a new
// line (C0, DEL and C1), and none of the marks that turn the direction of
// text (U+202A to U+202E, U+2066 to U+2069). An escape sequence colours a
// terminal that shows a log or an export (C1 has an escape of its own,
// U+009B), and a mark that turns text around makes one name look like
// another: a stop reads as a stop it is not. The marks that only lean a
// neutral character one way (U+200E, U+200F, U+061C) belong to ordinary text
// in a language written from right to left, and stay. Only a write is
// refused: what is kept already stays readable, and the web app shows none
// of these characters (api.ts).
const controlOrTurn = (code: number) =>
  (code < 0x20 && code !== 0x09 && code !== 0x0a) ||
  (code >= 0x7f && code <= 0x9f) ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069);
export const plainText = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) if (controlOrTurn(text.charCodeAt(i))) return false;
  return true;
};
// The same text without those characters: what an import writes of a file
// that holds them, since a file of an older Turfer stays readable, and what
// the web app shows and sends.
export const withoutControls = (text: string): string =>
  [...text].filter((character) => !controlOrTurn(character.charCodeAt(0))).join("");

// A name of a stop or a municipality without those characters: each run of
// them becomes one space, unless a space stands there already, and the name
// is trimmed. A stop is known by its key (nameKey), which takes a run of
// anything but letters and digits as one break between words, so the name
// keeps its key: "Sint\u202eJan" is "sint jan" to the server and "Sint Jan"
// on the screen. Removed outright, it would be "SintJan", another stop to
// the rules, and two stops of one file could become one (Codex on #77).
export function nameWithoutControls(text: string): string {
  let kept = "";
  let gap = false;
  for (const character of text) {
    if (controlOrTurn(character.charCodeAt(0))) {
      gap = true;
      continue;
    }
    if (gap && kept !== "" && !/\s$/u.test(kept) && !/\s/u.test(character)) kept += " ";
    gap = false;
    kept += character;
  }
  return kept.trim();
}
export const ClockTime = z.iso.time({ precision: -1 });

export const locales = ["nl", "fr", "de", "en"] as const;
export const Locale = z.enum(locales);
export type Locale = z.infer<typeof Locale>;

// The colour themes. A list, not a yes or no for dark: "oled" is Dark (OLED),
// with a black background. The database keeps the same list (the check on
// app.profile.theme): a new theme needs a migration.
export const themes = ["light", "dark", "oled"] as const;
export type Theme = (typeof themes)[number];
// What a visitor chooses: a theme, or whatever the system uses.
export const themeChoices = ["system", ...themes] as const;
export const ThemeChoice = z.enum(themeChoices);
export type ThemeChoice = z.infer<typeof ThemeChoice>;

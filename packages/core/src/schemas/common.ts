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

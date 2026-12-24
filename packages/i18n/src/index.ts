// Translations: one file per language, with Dutch as the source and the
// fallback. Only Dutch is filled in; French, German and English join in step
// 6.1 as files next to nl.json. Stop names are never translated: they reach
// a text as a value, as they are.
import { locales, type Locale } from "@turfer/core";
import { createInstance } from "i18next";
import nl from "./locales/nl.json" with { type: "json" };

type Dictionary = { [key: string]: string | Dictionary };

// "footer.copyright" for { footer: { copyright: "..." } }.
type Keys<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${Prefix}${K}` : Keys<T[K], `${Prefix}${K}.`>;
}[keyof T & string];
export type Key = Keys<typeof nl>;

// The languages that have a file.
export const dictionaries: Partial<Record<Locale, Dictionary>> & { nl: Dictionary } = { nl };

// The first language of the browser that Turfer speaks, else Dutch.
export function pickLocale(preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split("-")[0];
    const locale = locales.find((candidate) => candidate === base);
    if (locale && dictionaries[locale]) return locale;
  }
  return "nl";
}

export interface Translator {
  locale: Locale;
  t: (key: Key, values?: Record<string, string | number>) => string;
}

export function createTranslator(locale: Locale): Translator {
  const i18n = createInstance();
  void i18n.init({
    lng: locale,
    fallbackLng: "nl",
    resources: Object.fromEntries(
      Object.entries(dictionaries).flatMap(([code, translation]) => (translation ? [[code, { translation }]] : [])),
    ),
    initAsync: false,
    // Text goes into the page as text, never as HTML, so nothing to escape.
    interpolation: { escapeValue: false },
    returnNull: false,
  });
  return { locale, t: (key, values) => i18n.t(key, values ?? {}) };
}

// A day as 2026-12-14, written out: 14 december 2026. Read as noon UTC and
// written in UTC, so no time zone can move it to another day.
export function formatDay(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${day}T12:00:00Z`),
  );
}

export function formatNumber(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale).format(value);
}

// Distances are stored in metres and shown in kilometres.
export function formatDistance(metres: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, { style: "unit", unit: "kilometer", maximumFractionDigits: 1 }).format(
    metres / 1000,
  );
}

// Money is kept in cents, a cost per ride sometimes as a fraction of one,
// and shown in euros: € 27,50.
export function formatMoney(cents: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(cents / 100);
}

// Every key of a dictionary, sorted.
export function keysOf(dictionary: Dictionary, prefix = ""): string[] {
  return Object.entries(dictionary)
    .flatMap(([key, value]) => (typeof value === "string" ? [prefix + key] : keysOf(value, `${prefix}${key}.`)))
    .sort();
}

// The keys a source file passes to t() as a literal that the dictionary does
// not have. TypeScript refuses them too; this catches what slips past it.
export function missingKeys(source: string, dictionary: Dictionary): string[] {
  const known = new Set(keysOf(dictionary));
  return [...source.matchAll(/\bt\(\s*["'`]([\w.-]+)["'`]/g)]
    .map(([, key = ""]) => key)
    .filter((key) => !known.has(key));
}

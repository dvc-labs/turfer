// How every screen orders, names and shows the lines and stops of the book,
// the same way: lines by their number as a person counts (2 before 10), then
// bus before tram, then by id, so that two lines of one number never swap
// places; stops by name, then municipality, then id. A line or stop that is
// no longer in the book has the word for unknown from the translations. A
// line shows as its badge in its colour, named "Lijn 3" for a screen reader,
// and two stops with the arrow between them. The order of the routes is
// routeOrder in route-text.ts.
import type { Line, Locale, Stop } from "@turfer/core";
import type { App } from "./app.ts";
import { lineBadge } from "./components/line-badge.ts";
import { sign } from "./components/text.ts";

type T = App["t"];

// Numbers of lines as a person counts them: 2, 10, 70a.
export const byNumber = (locale: Locale) => (a: string, b: string): number => a.localeCompare(b, locale, { numeric: true });

export const byLineNumber = (locale: Locale) => (a: Line, b: Line): number =>
  byNumber(locale)(a.public_number, b.public_number) || a.mode.localeCompare(b.mode) || a.id.localeCompare(b.id);

export const byStopName = (locale: Locale) => (a: Stop, b: Stop): number =>
  a.name.localeCompare(b.name, locale) || (a.municipality ?? "").localeCompare(b.municipality ?? "", locale) || a.id.localeCompare(b.id);

// The number of a line or the name of a stop, by its id, from the book or
// from a file that is read in.
export const lineNumberOf = (t: T, book: { lines: readonly Pick<Line, "id" | "public_number">[] }, id: string): string =>
  book.lines.find((line) => line.id === id)?.public_number ?? t("rides.unknown");

export const stopNameOf = (t: T, book: { stops: readonly Pick<Stop, "id" | "name">[] }, id: string): string =>
  book.stops.find((stop) => stop.id === id)?.name ?? t("rides.unknown");

// The badge of a line by its number and colour, such as a line read from a
// file; lineBadgeOf for a line of the book.
export const badgeFor = (t: T, number: string, colour: string | undefined): HTMLElement => lineBadge({ line: number, name: t("network.lineName", { line: number }), colour });

export const lineBadgeOf = (t: T, book: { lines: readonly Pick<Line, "id" | "public_number">[]; colours: ReadonlyMap<string, string> }, id: string): HTMLElement =>
  badgeFor(t, lineNumberOf(t, book, id), book.colours.get(id));

// Two stops with the arrow between them, as in the prototype: for the eye an
// arrow, for a screen reader the word.
export const stopsBetween = (t: T, from: string, to: string): (Node | string)[] => [`${from} `, sign("→", t("network.to")), ` ${to}`];

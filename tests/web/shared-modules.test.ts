// The screens use the shared modules for what every screen does alike, never
// a copy of their own. A review of every screen (2026-12-30) found 23 places
// where a screen had its own code beside a shared block: two copies of a
// helper drift apart, and then the same thing looks or works differently on
// two screens. Each rule here reads the source of the web app, so a new
// screen that writes its own copy fails at once.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const web = join(root, "apps/web/src");

function filesOf(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesOf(join(dir, entry.name)) : entry.name.endsWith(".ts") ? [join(dir, entry.name)] : [],
  );
}

const sources = filesOf(web).map((file) => ({ file: relative(web, file), text: readFileSync(file, "utf8") }));

// The files of the web app whose text matches, outside those allowed.
const matching = (pattern: RegExp, allowed: readonly string[] = []) =>
  sources.filter(({ file, text }) => !allowed.includes(file) && pattern.test(text)).map(({ file }) => file);

describe("the screens of the web app", () => {
  it("read the source of every file of the web app", () => {
    expect(sources.length).toBeGreaterThan(30);
  });

  // "1 rit" or "39 ritten": counted in @turfer/i18n picks the form. A screen
  // that picks it itself names a key that ends in one or other.
  it("never pick the form of a count themselves", () => {
    expect(matching(/\.(one|other)["'`]|["'`](one|other)["'`]/)).toEqual([]);
  });

  // Lines by their number, then bus or tram, then id; stops by name, then
  // municipality, then id (book-text.ts). The order of the routes is
  // routeOrder in route-text.ts.
  it("never sort lines or stops themselves", () => {
    expect(matching(/(public_number|\.name)\.localeCompare\(/, ["book-text.ts", "route-text.ts"])).toEqual([]);
  });

  // A line or stop that is gone is named by stopNameOf and lineNumberOf,
  // with the word from the translations: never a sign typed in the code.
  it("never type a sign for a name that is not known", () => {
    expect(matching(/\?\?\s*["'`]\?["'`]/)).toEqual([]);
  });

  // The ride form and the route maker pick a line, bus or tram, a colour
  // and a stop with network-fields.ts, and save with form-save.ts. Each had
  // its own copy of every one of these, and the copies drifted apart.
  it("never copy the fields of a line or stop, or what a form does around a save", () => {
    const own = /\b(const|function|let)\s+(linesNumbered|lineNamed|modeNeed|askMode|stopNamed|stopOptions|knownLines|colourSeen|seeColour|colourOf|idFor|notSaved)\b/;

    expect(matching(own, ["network-fields.ts", "form-save.ts"])).toEqual([]);
    expect(matching(/t\(\s*["']signIn\.formStays["']/, ["form-save.ts"])).toEqual([]);
  });

  // Every screen opens with loadScreen and follows the book with followBook
  // (load-screen.ts): a ring while it reads, sign-in once the session is
  // gone, a newer build said as such, else its own sentence.
  it("never open or follow the book in their own way", () => {
    expect(matching(/outcomeOf\(failureOf\(\w+\)\)\s*===\s*"updated"\s*\?\s*"app\.outdated"/)).toEqual([]);
    expect(matching(/\bclient\.onChange\(/, ["load-screen.ts"])).toEqual([]);
  });

  // A line shows as its badge named "Lijn 3", and two stops with the arrow,
  // through book-text.ts; a ride as every list shows it through
  // rideSummary (ride-text.ts).
  it("never build the badge of a line or the arrow between two stops themselves", () => {
    // A block may build on another block; a screen may not.
    const screens = (files: string[]) => files.filter((file) => !file.startsWith("components/"));

    expect(screens(matching(/\blineBadge\(/, ["book-text.ts"]))).toEqual([]);
    expect(screens(matching(/\bsign\(\s*["']→/, ["book-text.ts"]))).toEqual([]);
    expect(matching(/\brideTitle\(/, ["ride-text.ts", "export-import.ts"])).toEqual([]);
  });

  // The actions of a row (Wis, Bewerk, Terugrit, Omhoog, Haal weg) are
  // rowButton and rowLink of components/list.ts, each named for its row.
  it("never build the actions of a row by hand", () => {
    const screens = (files: string[]) => files.filter((file) => !file.startsWith("components/"));

    expect(screens(matching(/kind:\s*"text"/))).toEqual([]);
  });

  // What became of a write is said with sayWrite (components/write-message.ts),
  // also by a form that goes to its list once it kept (goes). Only the page
  // itself (main.ts), sign-in and the saving of an export file, which writes
  // nothing to the account, call showToast.
  it("never say what became of a write with showToast themselves", () => {
    const screens = matching(/\bshowToast\(/, ["main.ts", "sign-in.ts", "export-import.ts"]).filter((file) => !file.startsWith("components/"));

    expect(screens).toEqual([]);
    const importCard = sources.find(({ file }) => file === "export-import.ts")?.text.split("function importCard")[1] ?? "";

    expect(importCard).not.toMatch(/\bshowToast\(/);
  });

  // Numbers, decimals and lists are written with formatNumber,
  // formatDecimal, formatDistance, formatMoney and formatList of
  // @turfer/i18n. The fields of a segment write kilometres as someone types
  // them, without grouping: that is the one other place.
  it("never write a number or a list with Intl themselves", () => {
    expect(matching(/new Intl\.(NumberFormat|ListFormat)\b/, ["components/segment-fields.ts"])).toEqual([]);
  });
});

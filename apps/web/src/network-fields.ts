// The fields of the network that the ride form and the route maker share: a
// line by its number, bus or tram, the colour of the line, and a stop by its
// name. Each form had its own copy of all of it, and the copies had begun to
// drift apart; a form that picks a line or a stop uses these
// (tests/web/shared-modules.test.ts).
//
// The rules of api/client.md hold here, once for both forms: a name that
// fits more than one line or stop is asked, never guessed (rule 3), and a
// colour the form only showed is never written (rule 8).
import { type Line, type Locale, type Mode, type Stop, lineKey, linePalette, modes, nameKey, nameWithoutControls } from "@turfer/core";
import type { Key } from "@turfer/i18n";
import type { App, Still } from "./app.ts";
import { byLineNumber, byStopName } from "./book-text.ts";
import { choiceGroup, setChoice } from "./components/choice-group.ts";
import { type Combobox, combobox } from "./components/combobox.ts";
import { formWide } from "./components/form.ts";
import { hint, region } from "./components/text.ts";
import type { PendingWrite } from "./pending-write.ts";

type Lines = { lines: readonly Line[] };
type Stops = { stops: readonly Stop[] };

// Bus or tram is asked for a number that is new, and for a number that both
// a bus and a tram of the account carry.
export type ModeNeed = "new" | "both" | null;

// The lines of a number, a bus and a tram may carry one.
export const linesNumbered = (book: Lines, number: string): Line[] => book.lines.filter((line) => lineKey(line.public_number) === lineKey(number));

export function modeNeed(book: Lines, number: string): ModeNeed {
  if (number.trim() === "") return null;
  const same = linesNumbered(book, number);
  if (same.length === 0) return "new";
  return new Set(same.map((known) => known.mode)).size > 1 ? "both" : null;
}

// The line a number means. Where the form asks bus or tram, the answer
// decides; where it does not, a number that one kind of line carries is
// that line, and bus or tram, which nobody answered, decides nothing.
// Undefined for a line that is new, null when more than one line fits and
// nothing tells which: one is never picked for the visitor. Two lines of one
// number and one kind have nothing to tell them apart by: the line the form
// opened with then stays the line, so a ride never moves to another line
// while its line is not changed.
export function lineNamed(book: Lines, number: string, { mode, asked, opensWith }: { mode: Mode; asked: boolean; opensWith?: string | undefined }): Line | null | undefined {
  const same = linesNumbered(book, number);
  const fits = asked ? same.filter((line) => line.mode === mode) : same;
  if (fits.length > 1) return fits.find((line) => line.id === opensWith) ?? null;
  return fits[0];
}

// Each number once, as a person counts, for the list and the quick choice.
export const knownLines = (book: Lines, locale: Locale): Line[] =>
  [...book.lines].filter((known, at, all) => all.findIndex((other) => lineKey(other.public_number) === lineKey(known.public_number)) === at).sort(byLineNumber(locale));

// The field of the line, typed or picked from the list.
export function lineField(app: App, { placeholder, value, onChange }: { placeholder: string; value: string; onChange: () => void }): Combobox {
  const { t, locale, client } = app;
  return combobox({
    label: t("network.line"),
    name: "line",
    options: knownLines(client.book(), locale).map((known) => known.public_number),
    heading: t("network.yourLines"),
    labels: { toggle: t("list.show") },
    placeholder,
    maxLength: 12,
    value,
    onChange,
  });
}

export interface ModeQuestion {
  // Where the question stands in the form: empty while nothing is asked.
  root: HTMLElement;
  mode: () => Mode;
  asked: () => ModeNeed;
  ask: (need: ModeNeed) => void;
}

// Bus or tram, with a hint that says why it is asked. both: the hint for a
// number that a bus and a tram carry, in the words of the form.
export function modeQuestion(app: Pick<App, "t">, { mode: first = "bus", both, onChange }: { mode?: Mode; both: Key; onChange: () => void }): ModeQuestion {
  const { t } = app;
  let mode: Mode = first;
  let asked: ModeNeed = null;
  const place = region();
  return {
    root: place.root,
    mode: () => mode,
    asked: () => asked,
    ask(need) {
      if (need === asked) return;
      asked = need;
      place.show(
        need
          ? [
              formWide(
                choiceGroup<Mode>({
                  legend: t("network.mode"),
                  name: "mode",
                  options: modes.map((value) => ({ value, label: t(`network.modes.${value}`) })),
                  value: mode,
                  onChange: (value) => {
                    mode = value;
                    // Another line of the same number: its colour, its route.
                    if (asked === "both") onChange();
                  },
                  legendShown: true,
                }),
                hint(need === "both" ? t(both) : t("network.modeHint")),
              ),
            ]
          : [],
      );
    },
  };
}

type ColourWrite = { colour: { lineId: string; color: string } };

export interface LineColour {
  // The colours to pick from, as swatches.
  root: HTMLElement;
  // The colour on show: the line's, or one just picked and not kept yet.
  shown: () => string | null;
  // What a save writes: only a colour the visitor picked.
  toWrite: () => string | null;
  // A colour this save wrote that came through, by the id of its line.
  kept: () => { lineId: string; color: string } | null;
  // Another line is meant now: its colour, not picked.
  show: (line: Line | null | undefined) => void;
  // Writes the colour that was picked at the click (toWrite then), on the
  // version of the colour row this form first saw, through the log of the
  // save (pending-write.ts). Nothing when none was picked, or the line has it.
  paint: (line: Pick<Line, "id">, painting: string | null, send: PendingWrite<ColourWrite>["send"]) => Promise<void>;
  // A colour of an earlier try whose answer never came, looked up in what a
  // next try just read.
  lookUp: (sent: object | null) => void;
  // Another device chose a colour meanwhile: read it and show it, not
  // picked, while the fields are as they were at the click. True when it
  // shows.
  readAfterConflict: (lineId: string, asAtTheClick: () => boolean, still: Still) => Promise<boolean>;
}

// The colour of the line. One that is picked holds for every ride of it.
// onShow: the colour on show changed, so that a badge can show it at once.
export function lineColour(app: App, { line, legendShown = true, onShow }: { line: Line | null | undefined; legendShown?: boolean; onShow: () => void }): LineColour {
  const { t, client } = app;
  const colourOf = (known: Line | null | undefined) => (known ? (client.book().colours.get(known.id) ?? null) : null);
  let colour = colourOf(line);
  let picked = false;
  let kept: { lineId: string; color: string } | null = null;
  // The version of the colour row of each line on show, as the form first
  // saw it: a picked colour is written on it, also on a next try after a
  // read, so that what another device chose meanwhile stays a conflict. Each
  // line keeps its own, and moves on only with a write for that line that
  // came through.
  const seen = new Map<string, number>();
  const see = (known: Line | null | undefined) => {
    if (known && !seen.has(known.id)) seen.set(known.id, client.colour(known.id)?.version ?? 0);
  };
  see(line);
  const swatches = choiceGroup<string>({
    legend: t("network.colour"),
    name: "line_colour",
    options: linePalette.map((entry) => ({ value: entry.color, label: t(`lineColour.${entry.name}`), colour: entry.color })),
    value: colour,
    onChange: (value) => {
      colour = value;
      picked = true;
      onShow();
    },
    look: "swatches",
    legendShown,
  });
  const showing = (value: string | null) => {
    colour = value;
    picked = false;
    setChoice(swatches, colour);
    onShow();
  };
  return {
    root: swatches,
    shown: () => colour,
    toWrite: () => (picked ? colour : null),
    kept: () => kept,
    show(known) {
      see(known);
      showing(colourOf(known));
    },
    async paint(known, painting, send) {
      if (painting === null || painting === client.book().colours.get(known.id)) return;
      // A line the form never showed, as one that is new at the click and
      // found after a read, has a row it never saw: version 0, so that a
      // colour another device gave the line meanwhile is a conflict, never
      // overwritten.
      const base = seen.get(known.id) ?? 0;
      const painted = await send({ colour: { lineId: known.id, color: painting } }, () => client.paintLine(known.id, painting, base));
      seen.set(known.id, painted.version);
      kept = { lineId: known.id, color: painting };
    },
    lookUp(sent) {
      if (!sent || !("colour" in sent)) return;
      const { lineId, color } = (sent as ColourWrite).colour;
      const known = client.colour(lineId);
      if (known && !known.deleted && known.color === color) {
        seen.set(lineId, known.version);
        kept = { lineId, color };
      }
    },
    async readAfterConflict(lineId, asAtTheClick, still) {
      const loaded = await client.load().then(
        () => true,
        () => false,
      );
      // The fields stayed open while it read: a line, bus or tram, or a
      // colour chosen meanwhile is newer than what was read, and stays.
      if (!loaded || !still() || !asAtTheClick()) return false;
      seen.set(lineId, client.colour(lineId)?.version ?? 0);
      showing(client.book().colours.get(lineId) ?? null);
      return true;
    },
  };
}

// Each stop by its name, with its municipality under it if it has one.
export const stopOption = (stop: Stop) => ({ label: stop.name, value: stop.id, ...(stop.municipality === null ? {} : { detail: stop.municipality }) });

export const stopOptions = (book: Stops, locale: Locale) => [...book.stops].sort(byStopName(locale)).map(stopOption);

// The field of a stop, typed or picked from the list of the stops.
export function stopField(
  app: App,
  { label, name, value, picked, placeholder, onChange }: { label: string; name: string; value: string; picked?: string | undefined; placeholder?: string; onChange?: () => void },
): Combobox {
  const { t, locale, client } = app;
  return combobox({
    label,
    name,
    options: stopOptions(client.book(), locale),
    heading: t("network.yourStops"),
    labels: { toggle: t("list.show") },
    maxLength: 60,
    value,
    ...(picked === undefined ? {} : { picked }),
    ...(placeholder === undefined ? {} : { placeholder }),
    ...(onChange === undefined ? {} : { onChange }),
  });
}

// The stop that is meant: the one picked from the list, as long as its name
// stays in the field; else the one the typed name fits. Undefined for a stop
// that is new, null when more than one stop fits and nothing tells which,
// and also when the stop that was picked is gone: a pick is that stop, never
// another one of its name. As at De Lijn, what stands between brackets is
// part of the name, so only the name counts. A stop written exactly as typed
// comes first; then one that is the same without capitals and punctuation.
// Where several fit, the stop the form opened with stays the stop, so a ride
// never moves to another stop while its stop is not changed; else the
// visitor picks it from the list.
export function stopNamed(book: Stops, typed: string, picked: string | null, opened?: string): Stop | null | undefined {
  if (picked !== null) return book.stops.find((stop) => stop.id === picked) ?? null;
  const key = nameKey(typed);
  if (key === "") return undefined;
  const exact = book.stops.filter((stop) => stop.name === nameWithoutControls(typed));
  const alike = exact.length > 0 ? exact : book.stops.filter((stop) => nameKey(stop.name) === key);
  if (alike.length > 1) return alike.find((stop) => stop.id === opened) ?? null;
  return alike[0];
}

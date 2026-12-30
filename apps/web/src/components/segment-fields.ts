// The distance and the duration between two neighbouring stops, as the route
// maker asks them: two small fields side by side, kilometres with a decimal
// comma and whole minutes, each with its unit beside it, as in the
// prototype. 0 minutes is a real value: less than a minute, as a timetable
// gives it. An empty field is a value nobody typed yet, and is marked until
// it is filled. The label of each field says it all for a screen reader:
// "Afstand van Gent Zuid naar Gent Korenmarkt, in km". A value the fields
// start with stays as it was until its field changes: 90 seconds show as 2
// minutes, and are still 90 seconds when nobody touched them.
import { type Locale, mostSegmentMetres, mostSegmentSeconds } from "@turfer/core";
import { el, uniqueId } from "../dom.ts";

// The most a segment may be, as the server has it: 200 km and 4 hours.
const mostMinutes = mostSegmentSeconds / 60;

// Kilometres as someone types them, with a comma or a point, in metres, up to
// the most there may be: that of a segment, or of a ride for the ride form
// (mostRideMetres). Null for an empty field, undefined for what is no
// distance. The one way Turfer reads kilometres.
export function parseKilometres(typed: string, most = mostSegmentMetres): number | null | undefined {
  const value = typed.trim();
  if (value === "") return null;
  if (!/^\d{1,4}([.,]\d{1,3})?$/.test(value)) return undefined;
  const metres = Math.round(Number(value.replace(",", ".")) * 1000);
  return metres >= 1 && metres <= most ? metres : undefined;
}

// Whole minutes, in seconds. Null for an empty field, undefined for what is
// no duration of a segment.
export function parseMinutes(typed: string): number | null | undefined {
  const value = typed.trim();
  if (value === "") return null;
  if (!/^\d{1,3}$/.test(value)) return undefined;
  const minutes = Number(value);
  return minutes <= mostMinutes ? minutes * 60 : undefined;
}

// Metres as kilometres in the way of the language, as someone would type
// them: 0,6.
export const showKilometres = (metres: number, locale: Locale): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 3, useGrouping: false }).format(metres / 1000);

const showMinutes = (seconds: number): string => String(Math.round(seconds / 60));

export interface SegmentFieldsOptions {
  name: string;
  // What a screen reader hears for each field, in full.
  labels: { distance: string; duration: string };
  // What the eye sees beside each field: km and min.
  units: { distance: string; duration: string };
  // Metres and seconds, or null for nothing typed yet.
  distance: number | null;
  duration: number | null;
  locale: Locale;
  // A line under the fields, such as what is still missing or the other
  // lines that run this segment.
  note?: string;
  // A value that was typed and left.
  onChange?: () => void;
}

export interface SegmentFields {
  root: HTMLElement;
  distance: HTMLInputElement;
  duration: HTMLInputElement;
  // What is typed, in metres and seconds: null for empty, undefined for what
  // is no value.
  values: () => { distance_m: number | null | undefined; duration_s: number | null | undefined };
  setNote: (text: string) => void;
  // What is wrong with the segment, said with the field it is about.
  setError: (message: string | null, on?: "distance" | "duration") => void;
}

export function segmentFields({ name, labels, units, distance, duration, locale, note = "", onChange }: SegmentFieldsOptions): SegmentFields {
  const id = uniqueId(name);
  const [noteId, errorId] = [`${id}-note`, `${id}-error`];
  const noteLine = el("p", { class: "hint segment-fields__note", attrs: { id: noteId } }, note);
  const error = el("p", { class: "field__error", attrs: { id: errorId, "aria-live": "polite" } });

  const part = (which: "distance" | "duration", value: string, keyboard: string) => {
    const inputId = `${id}-${which}`;
    const input = el("input", {
      class: "segment-fields__input",
      attrs: { id: inputId, name: `${name}-${which}`, type: "text", inputmode: keyboard, autocomplete: "off", "aria-describedby": noteId },
    });
    input.value = value;
    const mark = () => input.classList.toggle("segment-fields__input--empty", input.value.trim() === "");
    mark();
    input.addEventListener("input", mark);
    if (onChange) input.addEventListener("change", onChange);
    return {
      input,
      root: el(
        "span",
        { class: "segment-fields__part" },
        el("label", { class: "visually-hidden", attrs: { for: inputId } }, labels[which]),
        input,
        el("span", { class: "segment-fields__unit", attrs: { "aria-hidden": "true" } }, units[which]),
      ),
    };
  };
  const [shownDistance, shownDuration] = [distance === null ? "" : showKilometres(distance, locale), duration === null ? "" : showMinutes(duration)];
  const kilometres = part("distance", shownDistance, "decimal");
  const minutes = part("duration", shownDuration, "numeric");
  // What a field holds: what it started with while it shows that still.
  const read = <V>(input: HTMLInputElement, shown: string, start: V | null, parse: (typed: string) => V | null | undefined) =>
    start !== null && input.value.trim() === shown ? start : parse(input.value);

  return {
    root: el("div", { class: "segment-fields" }, el("div", { class: "segment-fields__row" }, kilometres.root, minutes.root), noteLine, error),
    distance: kilometres.input,
    duration: minutes.input,
    values: () => ({
      distance_m: read(kilometres.input, shownDistance, distance, parseKilometres),
      duration_s: read(minutes.input, shownDuration, duration, parseMinutes),
    }),
    setNote(text) {
      noteLine.textContent = text;
    },
    setError(message, on) {
      error.textContent = message ?? "";
      for (const [which, input] of [
        ["distance", kilometres.input],
        ["duration", minutes.input],
      ] as const) {
        const wrong = message !== null && which === on;
        input.setAttribute("aria-describedby", wrong ? `${noteId} ${errorId}` : noteId);
        if (wrong) input.setAttribute("aria-invalid", "true");
        else input.removeAttribute("aria-invalid");
      }
    },
  };
}

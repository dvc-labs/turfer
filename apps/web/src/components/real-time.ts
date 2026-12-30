// A real time beside the planned one, as in the artefact (L9 of the UI review
// of 3.9a): the time and its delay after it, "18:44 +4", red when late and
// blue when early; on time, the time alone. The sign + or - says it without
// colour, and a screen reader hears words instead of the sign: "18:44 (4
// minuten te laat)".
import { el } from "../dom.ts";
import { showDelay } from "./delay-field.ts";

export interface RealTimeOptions {
  // The real time on the clock: "18:44".
  time: string;
  // The delay in minutes: late above 0, early below.
  delay: number;
  // The delay in words, for a screen reader: "4 minuten te laat".
  said: string;
}

export function realTime({ time, delay, said }: RealTimeOptions): HTMLSpanElement {
  if (delay === 0) return el("span", { class: "real-time" }, time);
  return el(
    "span",
    { class: `real-time real-time--${delay > 0 ? "late" : "early"}` },
    time,
    " ",
    el("span", { class: "real-time__delay", attrs: { "aria-hidden": "true" } }, showDelay(delay)),
    el("span", { class: "visually-hidden" }, ` (${said})`),
  );
}

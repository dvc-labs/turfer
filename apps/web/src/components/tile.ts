// A tile: a small label, one big figure and a line of detail, such as
// "Ritten", "12 / 15" and "minimum 10". Tiles stand in a grid, as a list of
// terms and their values. A bar can show how far along something is.
import { el } from "../dom.ts";

export interface ProgressOptions {
  // From 0 to 1.
  value: number;
  label: string;
  // Red for a line that runs late.
  tone?: "accent" | "late";
}

export function progressBar({ value, label, tone = "accent" }: ProgressOptions): HTMLElement {
  const percent = String(Math.round(Math.min(1, Math.max(0, value)) * 100));
  const bar = el(
    "div",
    {
      class: tone === "late" ? "progress progress--late" : "progress",
      attrs: { role: "progressbar", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": percent },
    },
    el("span", { class: "progress__done" }),
  );
  bar.style.setProperty("--progress", `${percent}%`);
  return bar;
}

export interface TileOptions {
  label: string;
  value: string;
  // What the figure is out of, such as "/ 15".
  of?: string;
  // A line of detail, or words with a sign between them, such as the two
  // stops of a ride with the arrow.
  detail?: string | (Node | string)[];
  tone?: "plain" | "good";
  progress?: ProgressOptions;
}

export function tile({ label, value, of, detail, tone = "plain", progress }: TileOptions): HTMLElement {
  return el(
    "div",
    { class: "tile" },
    el("dt", { class: "tile__label" }, label),
    el(
      "dd",
      { class: tone === "good" ? "tile__value tile__value--good" : "tile__value" },
      value,
      of ? el("span", { class: "tile__of" }, ` ${of}`) : null,
    ),
    detail ? el("dd", { class: "tile__detail" }, ...(typeof detail === "string" ? [detail] : detail)) : null,
    progress ? el("dd", { class: "tile__progress" }, progressBar(progress)) : null,
  );
}

// Two tiles a row on a phone, four from 560 px on; or two by two whatever the
// width (across 2), as four tiles on a card beside the rides (wish (d)).
export function tileGrid(tiles: HTMLElement[], { across }: { across?: 2 } = {}): HTMLElement {
  return el("dl", { class: across === 2 ? "tile-grid tile-grid--two" : "tile-grid" }, ...tiles);
}

// The first few things of a list, each with its place, its name and its
// value on one line, such as the stops visited most. A real ordered list:
// a screen reader hears the place from the list, so the number is for the
// eye only.
import { el } from "../dom.ts";

export interface RankingRow {
  name: string | Node;
  // Short, such as "12×".
  value: string;
}

export function ranking({ label, rows }: { label: string; rows: readonly RankingRow[] }): HTMLOListElement {
  return el(
    "ol",
    { class: "ranking", attrs: { "aria-label": label } },
    ...rows.map((row, at) =>
      el(
        "li",
        { class: "ranking__row" },
        el("span", { class: "ranking__place", attrs: { "aria-hidden": "true" } }, String(at + 1)),
        el("span", { class: "ranking__name" }, row.name),
        el("span", { class: "ranking__value" }, row.value),
      ),
    ),
  );
}

// Bars that compare a few items, such as the rides per line: a lead (the
// block of the line), a bar as a share of the largest, and the count in
// words. The bar is for the eye; the count says the same to a screen reader.
import { el } from "../dom.ts";

export interface BarRow {
  lead: Node | string;
  value: number;
  max: number;
  text: string;
}

export interface BarsOptions {
  label: string;
  rows: readonly BarRow[];
  // Red for rides that ran late.
  tone?: "accent" | "late";
}

const share = (value: number, max: number) => (max > 0 ? Math.round(Math.min(1, Math.max(0, value / max)) * 100) : 0);

export function bars({ label, rows, tone = "accent" }: BarsOptions): HTMLUListElement {
  return el(
    "ul",
    { class: tone === "late" ? "bars bars--late" : "bars", attrs: { "aria-label": label } },
    ...rows.map((row) => {
      const bar = el("span", { class: "bars__bar", attrs: { "aria-hidden": "true" } }, el("span", { class: "bars__fill" }));
      bar.style.setProperty("--progress", `${String(share(row.value, row.max))}%`);
      return el("li", { class: "bars__row" }, el("span", { class: "bars__lead" }, row.lead), bar, el("span", { class: "bars__count" }, row.text));
    }),
  );
}

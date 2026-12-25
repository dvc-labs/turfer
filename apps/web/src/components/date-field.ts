// A date: a text field that shows the day as the language writes it,
// 21/12/2026 (21.12.2026 in German), with a button that opens the month grid. Typing works as well as picking. Turfer
// draws the grid itself; the browser's own date picker is not used.
import type { Locale } from "@turfer/core";
import { el } from "../dom.ts";
import { field, type Field } from "./field.ts";
import { monthGrid } from "./month-grid.ts";
import { popup } from "./popup.ts";

export interface DateFieldOptions {
  label: string;
  name: string;
  // Days as 2026-12-21.
  value?: string;
  // Today, and the last day, may be asked anew each time the calendar
  // opens: a form may stay open past midnight.
  today: string | (() => string);
  // The first and the last day the grid offers. A day outside them can still
  // be typed: the screen then explains why it cannot be kept.
  min?: string;
  max?: string | (() => string);
  locale: Locale;
  labels: { open: string; previousMonth: string; nextMonth: string };
  hint?: string;
  placeholder?: string;
  onChange?: (day: string | null) => void;
}

export interface DateField extends Field {
  value: () => string | null;
  setValue: (day: string | null) => void;
}

// A day as someone types it: 21/12/2026, 3-12-2026, 3.1.2027, 21/12/26 or
// 2026-12-21, and with digits alone, 21122026 or 211226, since the keypad of
// a phone may have no slash, point or dash. Null when it is no day that
// exists.
export function parseDay(typed: string): string | null {
  const text = typed.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const local = /^(\d{1,2})\s*[/.\- ]\s*(\d{1,2})\s*[/.\- ]\s*(\d{2}|\d{4})$/.exec(text);
  const digits = /^(\d{2})(\d{2})(\d{2}|\d{4})$/.exec(text);
  const dayFirst = local ?? digits;
  const parts = iso ? [iso[1], iso[2], iso[3]] : dayFirst ? [dayFirst[3], dayFirst[2], dayFirst[1]] : null;
  if (!parts) return null;
  const [year, month, day] = parts.map(Number) as [number, number, number];
  try {
    return Temporal.PlainDate.from({ year: year < 100 ? 2000 + year : year, month, day }, { overflow: "reject" }).toString();
  } catch {
    return null;
  }
}

export function dateField({
  label,
  name,
  value,
  today,
  min,
  max,
  locale,
  labels,
  hint,
  placeholder,
  onChange,
}: DateFieldOptions): DateField {
  // The day as the language writes it in Belgium, always day, month, year
  // with two, two and four digits: 21/12/2026 in Dutch, French and English,
  // 21.12.2026 in German.
  const shown = new Intl.DateTimeFormat(`${locale}-BE`, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
  const show = (day: string | null) => (day ? shown.format(new Date(`${day}T12:00:00Z`)) : "");

  const base = field({
    label,
    name,
    type: "number",
    autocomplete: "off",
    ...(hint ? { hint } : {}),
    ...(placeholder ? { placeholder } : {}),
  });
  const { input, control } = base;
  // A form reads the day under the name of the field as the API takes it,
  // 2026-12-21, while the field one types in shows it the Belgian way. So
  // the name goes to a hidden field that holds the day, or nothing while
  // what was typed is no day.
  input.removeAttribute("name");
  const sent = el("input", { attrs: { type: "hidden", name } });
  base.root.append(sent);

  const current = () => parseDay(input.value);
  const keep = () => {
    sent.value = current() ?? "";
  };
  const setValue = (day: string | null) => {
    input.value = show(day);
    keep();
  };
  setValue(value ?? null);
  const todayNow = () => (typeof today === "function" ? today() : today);
  const grid = monthGrid({
    month: (value ?? todayNow()).slice(0, 7),
    today,
    selected: value,
    min,
    max,
    locale,
    labels,
    onPick: (day) => {
      setValue(day);
      panel.close({ focus: true });
      onChange?.(day);
    },
  });
  const opener = el("button", {
    class: "field__toggle",
    attrs: { type: "button", "aria-label": labels.open },
    on: {
      click: () => {
        if (panel.isOpen()) {
          panel.close();
          return;
        }
        const day = current();
        grid.show((day ?? todayNow()).slice(0, 7), day ?? undefined);
        panel.open();
        grid.focus();
      },
    },
  });
  const sheet = el("div", { attrs: { role: "dialog", "aria-label": labels.open } }, grid.root);
  control.classList.add("field__control--toggle");
  control.append(opener, sheet);
  const panel = popup({ root: control, panel: sheet, opener });

  input.addEventListener("change", () => {
    const day = current();
    if (day) setValue(day);
    else keep();
    onChange?.(day);
  });

  return { ...base, value: current, setValue };
}

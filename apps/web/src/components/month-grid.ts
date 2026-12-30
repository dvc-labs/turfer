// One month as a grid of days, from Monday on. The date field opens it to
// pick a day, and the calendar of the rides shows the same grid. One stop for
// the Tab key; the arrow keys walk the days, Page Up and Page Down the
// months, and a click (or Enter, or the space bar) picks. Days are plain
// calendar days, as on the clock in Brussels: no time zone can move them.
import type { Locale } from "@turfer/core";
import { el, uniqueId } from "../dom.ts";
import { button } from "./button.ts";

export interface MonthGridOptions {
  // The month to show first: 2026-12.
  month: string;
  // Today, and the last day that can be picked, may be asked anew each time
  // the grid is drawn: a screen may stay open past midnight.
  today: string | (() => string);
  selected?: string | undefined;
  // The first and the last day that can be picked.
  min?: string | undefined;
  max?: string | (() => string) | undefined;
  locale: Locale;
  labels: { previousMonth: string; nextMonth: string };
  onPick: (day: string) => void;
  // What a day shows under its number, such as its rides, and how that is
  // said. A marked day stands out.
  cell?: (day: string) => { detail?: string; name?: string; marked?: boolean } | undefined;
  // Also shows the month before, under the month on show, where a screen has
  // room for it. Its days can be picked with a pointer; the keyboard reaches
  // each of them through the month above, so it adds no stop for the Tab key.
  previous?: boolean;
  // Hears the month on show (2026-12): at first, and whenever it changes, by
  // Vorige, Volgende, the keyboard or show(), as the month beside the rides
  // on a wide screen follows it.
  onMonth?: (month: string) => void;
}

export interface MonthGrid {
  root: HTMLElement;
  show: (month: string, selected?: string) => void;
  // Draws the month on show anew, as after what a day shows has changed.
  refresh: () => void;
  // Shows the month before as well, or no longer.
  setPrevious: (shown: boolean) => void;
  // Puts the focus on the day that the Tab key would reach.
  focus: () => void;
}

const { PlainDate, PlainYearMonth } = Temporal;
const atNoon = (day: Temporal.PlainDate) => new Date(`${day.toString()}T12:00:00Z`);

export function monthGrid({ month, today, selected, min, max, locale, labels, onPick, cell, previous: withPrevious = false, onMonth }: MonthGridOptions): MonthGrid {
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  const monthName = format({ month: "long", year: "numeric" });
  const dayName = format({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const weekdayName = format({ weekday: "short" });
  const first = min ? PlainDate.from(min) : null;
  const dayNow = (day: string | (() => string) | undefined) => (typeof day === "function" ? day() : day);
  const lastNow = () => {
    const day = dayNow(max);
    return day ? PlainDate.from(day) : null;
  };
  // As they are at the latest drawing.
  let last = lastNow();
  let todayIs = dayNow(today) ?? "";
  const allowed = (day: Temporal.PlainDate) =>
    (!first || PlainDate.compare(day, first) >= 0) && (!last || PlainDate.compare(day, last) <= 0);

  let shown = PlainYearMonth.from(month);
  // The month the screen last heard of (onMonth).
  let told = "";
  let chosen = selected ? PlainDate.from(selected) : null;
  // The one day the Tab key reaches.
  let current = chosen ?? PlainDate.from(todayIs);

  const titleId = uniqueId("month");
  const title = el("p", { class: "month-grid__title", attrs: { id: titleId, "aria-live": "polite" } });
  const previous = button({ label: "‹", kind: "secondary", size: "compact", name: labels.previousMonth, onClick: () => turn(-1) });
  const next = button({ label: "›", kind: "secondary", size: "compact", name: labels.nextMonth, onClick: () => turn(1) });
  const days = el("div", { class: "month-grid__days", attrs: { role: "group", "aria-labelledby": titleId } });
  // 1 January 2024 was a Monday.
  const monday = PlainDate.from("2024-01-01");
  const weekdayRow = () =>
    el(
      "div",
      { class: "month-grid__weekdays", attrs: { "aria-hidden": "true" } },
      ...[0, 1, 2, 3, 4, 5, 6].map((offset) =>
        el("span", { class: "month-grid__weekday" }, weekdayName.format(atNoon(monday.add({ days: offset })))),
      ),
    );
  const weekdays = weekdayRow();
  // The month before, when a screen asks for it.
  let showsPrevious = withPrevious;
  const beforeId = uniqueId("month");
  const beforeTitle = el("p", { class: "month-grid__title", attrs: { id: beforeId } });
  const beforeDays = el("div", { class: "month-grid__days", attrs: { role: "group", "aria-labelledby": beforeId } });
  const before = el("div", { class: "month-grid__before" }, beforeTitle, weekdayRow(), beforeDays);

  const monthOf = (day: Temporal.PlainDate) => PlainYearMonth.from({ year: day.year, month: day.month });

  function draw() {
    last = lastNow();
    todayIs = dayNow(today) ?? "";
    // A month wholly outside the first and the last day has no day to stand
    // on, so the keyboard could not reach the grid: show the nearest month
    // that has one instead.
    const asked = shown.toPlainDate({ day: 1 });
    const range = !first || !last || PlainDate.compare(first, last) <= 0;
    if (range && last && PlainDate.compare(asked, last) > 0) {
      shown = monthOf(last);
      current = last;
    } else if (range && first && PlainDate.compare(asked.add({ months: 1 }).subtract({ days: 1 }), first) < 0) {
      shown = monthOf(first);
      current = first;
    }
    if (shown.toString() !== told) {
      told = shown.toString();
      onMonth?.(told);
    }
    const start = shown.toPlainDate({ day: 1 });
    const inMonth = (day: Temporal.PlainDate | null): day is Temporal.PlainDate =>
      day !== null && day.year === shown.year && day.month === shown.month;
    // The Tab key reaches a day of this month that can be picked: a day
    // that is off takes no focus, and the grid could not be reached at all.
    // Typed past the last day, the nearest day that can be picked takes over.
    if (!inMonth(current) || !allowed(current)) {
      const open = Array.from({ length: shown.daysInMonth }, (_, index) => start.add({ days: index })).filter(allowed);
      const wanted = inMonth(current) ? current : inMonth(chosen) ? chosen : null;
      const apart = (day: Temporal.PlainDate) => (wanted ? Math.abs(day.until(wanted).days) : 0);
      current = open.reduce<Temporal.PlainDate | null>((best, day) => (best && apart(best) <= apart(day) ? best : day), null) ?? start;
    }
    title.textContent = monthName.format(atNoon(start));
    previous.disabled = first !== null && PlainDate.compare(start.subtract({ days: 1 }), first) < 0;
    next.disabled = last !== null && PlainDate.compare(start.add({ months: 1 }), last) > 0;

    days.replaceChildren(...monthDays(shown));

    if (!showsPrevious) {
      before.remove();
      return;
    }
    const earlier = shown.subtract({ months: 1 });
    beforeTitle.textContent = monthName.format(atNoon(earlier.toPlainDate({ day: 1 })));
    beforeDays.replaceChildren(...monthDays(earlier));
    root.append(before);
  }

  // The days of a month, after the blanks that put day 1 under its weekday.
  // The one day that takes the Tab key is always in the month on show, so
  // the month before has none.
  function monthDays(of: Temporal.PlainYearMonth): HTMLElement[] {
    const start = of.toPlainDate({ day: 1 });
    const blanks = Array.from({ length: start.dayOfWeek - 1 }, () => el("span", { class: "month-grid__blank" }));
    const buttons = Array.from({ length: of.daysInMonth }, (_, index) => {
      const day = start.add({ days: index });
      const iso = day.toString();
      const extra = cell?.(iso);
      const isChosen = chosen !== null && day.equals(chosen);
      const classes = [
        "month-grid__day",
        isChosen && "month-grid__day--chosen",
        iso === todayIs && "month-grid__day--today",
        extra?.marked && "month-grid__day--marked",
      ];
      const name = dayName.format(atNoon(day));
      return el(
        "button",
        {
          class: classes.filter(Boolean).join(" "),
          attrs: {
            type: "button",
            tabindex: day.equals(current) ? "0" : "-1",
            "data-day": iso,
            "aria-label": extra?.name ? `${name}, ${extra.name}` : name,
            "aria-pressed": isChosen ? "true" : "false",
            ...(iso === todayIs ? { "aria-current": "date" } : {}),
            ...(allowed(day) ? {} : { disabled: "" }),
          },
          on: { click: () => onPick(iso) },
        },
        String(day.day),
        extra?.detail ? el("span", { class: "month-grid__detail" }, extra.detail) : null,
      );
    });
    return [...blanks, ...buttons];
  }

  const focus = () => days.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();

  function go(day: Temporal.PlainDate) {
    current = day;
    shown = monthOf(day);
    draw();
    focus();
  }

  function turn(months: number) {
    // The days are drawn anew. A day that had the focus is gone then, and
    // the focus would fall to the page, where the arrow keys do nothing: it
    // goes to a day of the new month. So it does when the button that was
    // used is switched off, since such a button cannot hold the focus.
    const onDay = days.contains(document.activeElement);
    shown = shown.add({ months });
    draw();
    const active = document.activeElement;
    if (onDay || (active instanceof HTMLButtonElement && active.disabled)) focus();
  }

  const steps: Record<string, { days?: number; months?: number }> = {
    ArrowLeft: { days: -1 },
    ArrowRight: { days: 1 },
    ArrowUp: { days: -7 },
    ArrowDown: { days: 7 },
    PageUp: { months: -1 },
    PageDown: { months: 1 },
  };
  days.addEventListener("keydown", (event) => {
    const step = steps[event.key];
    const target =
      event.key === "Home"
        ? current.subtract({ days: current.dayOfWeek - 1 })
        : event.key === "End"
          ? current.add({ days: 7 - current.dayOfWeek })
          : step
            ? current.add(step)
            : null;
    if (!target) return;
    event.preventDefault();
    if (allowed(target)) go(target);
    // A whole month further may fall outside: then as far as it goes.
    else if (step?.months && first && PlainDate.compare(target, first) < 0) go(first);
    else if (step?.months && last && PlainDate.compare(target, last) > 0) go(last);
  });

  const root = el("div", { class: "month-grid" }, el("div", { class: "month-grid__head" }, previous, title, next), weekdays, days);
  draw();

  return {
    root,
    show(nextMonth, nextSelected) {
      shown = PlainYearMonth.from(nextMonth);
      chosen = nextSelected ? PlainDate.from(nextSelected) : null;
      if (chosen) current = chosen;
      draw();
    },
    // The days are new elements then: a day that had the focus keeps it, as
    // when the month is turned, so the arrow keys go on from where they were.
    refresh() {
      const onDay = days.contains(document.activeElement);
      draw();
      if (onDay) focus();
    },
    setPrevious(shown) {
      showsPrevious = shown;
      draw();
    },
    focus,
  };
}

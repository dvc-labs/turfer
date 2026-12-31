// Goals with how far each is, such as the rewards: one list that scrolls in
// its card. Each goal is a button with its name and how far it is ("3 van
// 5", or "Behaald" once reached) on one line, and under them a bar for the
// eye, or the reason where there is no honest figure ("Nog geen pas"). A tap
// opens what the goal means under the goal itself, one at a time; a second
// tap closes it. Flat, as every block: no icons or medals, the bar in the
// accent, and green once reached.
import { el, uniqueId } from "../dom.ts";

export interface ProgressItem {
  label: string;
  // How far, in a few words: "3 van 5", or "Behaald" once reached. Empty
  // where a reason stands in the place of the bar.
  value: string;
  reached: boolean;
  // From 0 to 1, for the bar. Null where there is no honest figure: the
  // reason then stands in its place.
  progress: number | null;
  reason?: string;
  // What shows under the goal once it is tapped, a line each.
  detail: readonly string[];
  // What the goal is, the same when the list is drawn anew, such as the id
  // of a reward: its button carries it for the keyboard (controlsIn), and
  // open names it.
  key?: string;
}

export interface ProgressListOptions {
  label: string;
  items: readonly ProgressItem[];
  // The goal shown open, by its key: a list drawn anew while one was open,
  // as when a ride is kept meanwhile, keeps it open (CodeRabbit on the
  // repair).
  open?: string | null;
}

// The goal of a list that is open, by its key, before the list is drawn
// anew; null when none is.
export function openGoal(block: Element): string | null {
  return block.querySelector('.progress-list__head[aria-expanded="true"]')?.getAttribute("data-key") ?? null;
}

// The bar is for the eye: the words on the button say the same.
function bar(progress: number): HTMLElement {
  const done = el("span", { class: "progress", attrs: { "aria-hidden": "true" } }, el("span", { class: "progress__done" }));
  done.style.setProperty("--progress", `${String(Math.round(Math.min(1, Math.max(0, progress)) * 100))}%`);
  return done;
}

export function progressList({ label, items, open = null }: ProgressListOptions): HTMLElement {
  const buttons: HTMLButtonElement[] = [];
  const details: HTMLElement[] = [];
  const toggle = (at: number) => {
    const opening = buttons[at]?.getAttribute("aria-expanded") !== "true";
    buttons.forEach((button, each) => {
      const open = opening && each === at;
      button.setAttribute("aria-expanded", String(open));
      const detail = details[each];
      if (detail) detail.hidden = !open;
    });
  };
  const rows = items.map((item, at) => {
    const opened = open !== null && item.key === open;
    const detail = el("div", { class: "progress-list__detail", attrs: { id: uniqueId("progress-list") } }, ...item.detail.map((line) => el("p", {}, line)));
    detail.hidden = !opened;
    const button = el(
      "button",
      {
        class: "progress-list__head",
        attrs: { type: "button", "aria-expanded": String(opened), "aria-controls": detail.id, ...(item.key === undefined ? {} : { "data-key": item.key }) },
        on: { click: () => toggle(at) },
      },
      // A space between the parts, so a screen reader says them as words:
      // the grid lays them out, and draws no space of its own.
      el("span", { class: "progress-list__name" }, item.label),
      item.value ? " " : null,
      item.value ? el("span", { class: "progress-list__value" }, item.value) : null,
      item.progress === null ? " " : null,
      item.progress === null ? el("span", { class: "progress-list__reason" }, item.reason ?? "") : bar(item.progress),
    );
    buttons.push(button);
    details.push(detail);
    return el("li", { class: item.reached ? "progress-list__item progress-list__item--reached" : "progress-list__item" }, button, detail);
  });
  return el("div", { class: "progress-list" }, el("ul", { class: "progress-list__items", attrs: { "aria-label": label } }, ...rows));
}

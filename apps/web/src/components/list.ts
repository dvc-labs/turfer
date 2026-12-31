// A list and its rows, such as the rides: on the left a short lead (the
// day), then a title, a line of detail and the actions of that row. A long
// list shows a part at a time, with a pager to leaf through it.
import { el } from "../dom.ts";
import { button, buttonLink } from "./button.ts";

export interface ListOptions {
  items: HTMLLIElement[];
  // Ordered when the order means something, such as the stops of a route.
  ordered?: boolean;
  label?: string;
}

export function list({ items, ordered = false, label }: ListOptions): HTMLElement {
  return el(ordered ? "ol" : "ul", { class: "list", attrs: label ? { "aria-label": label } : {} }, ...items);
}

export interface ListRowOptions {
  title: string | (Node | string)[];
  // One line, or two under each other, such as the day of the week above
  // the date.
  lead?: string | Node | readonly [string, string];
  // One line of detail; or parts side by side that wrap with a gap, such as
  // the badges of the lines that stop at a stop; or one line of text with
  // parts in it, such as a real time in colour (inline).
  meta?: string | readonly (Node | string)[] | { inline: readonly (Node | string)[] };
  actions?: HTMLElement[];
}

export function listRow({ title, lead, meta, actions = [] }: ListRowOptions): HTMLLIElement {
  // Read as one line: "ma 21/12".
  const leads = Array.isArray(lead) ? [el("span", {}, lead[0] as string), " ", el("span", {}, lead[1] as string)] : [lead as string | Node | undefined];
  return el(
    "li",
    { class: "list-row" },
    lead ? el("div", { class: "list-row__lead" }, ...leads) : null,
    el(
      "div",
      { class: "list-row__body" },
      el("p", { class: "list-row__title" }, ...(typeof title === "string" ? [title] : title)),
      typeof meta === "string"
        ? el("p", { class: "list-row__meta" }, meta)
        : meta && "inline" in meta
          ? el("p", { class: "list-row__meta" }, ...meta.inline)
          : meta
            ? el("div", { class: "list-row__meta list-row__meta--parts" }, ...meta)
            : null,
    ),
    // A part of the row of its own: on a phone it takes the whole width.
    actions.length > 0 ? el("div", { class: "list-row__actions" }, ...actions) : null,
  );
}

export interface KeepingFocusOptions {
  // The control the keyboard was on, where it lost the focus before the
  // drawing: as Wis, which is off while it waits for the server, held where
  // it stood when it was clicked (heldAt), since the list may be drawn
  // anew meanwhile; or the key of a control to go to once it is drawn, as
  // Wis of a row that comes back. Without it, the control that has the
  // focus now.
  held?: Held | HTMLElement | string | null;
  // The block the list is drawn in, which stays: its headings are where the
  // keyboard goes when no row of its list is left.
  within?: HTMLElement | undefined;
}

// What a control does: the last word of its key ("wipe" of "r1 wipe"). A
// key of one word, such as "next", belongs to no row.
const actionOf = (key: string): string | null => {
  const words = key.split(" ");
  return words.length > 1 ? (words.at(-1) ?? null) : null;
};
const listOf = (control: Element): string => control.closest("ul, ol")?.getAttribute("aria-label") ?? "";
const off = (control: HTMLElement) => control instanceof HTMLButtonElement && control.disabled;

// Where a control stood: what it does, in which list, as how many-th of the
// controls there that do the same, and in which card.
interface Place {
  action: string;
  list: string;
  at: number;
  card: number;
}

// A control the keyboard was on: its key, and where it stood then.
// A control the keyboard was on: its key, and where it stood then. Or a
// heading, which has no key: where it stood is all there is of it.
export interface Held {
  key: string | null;
  place: Place | null;
}

function placeOf(controls: ReadonlyMap<string, HTMLElement>, key: string, within: HTMLElement | undefined): Place | null {
  const control = controls.get(key);
  const action = actionOf(key);
  if (!control || action === null) return null;
  const list = listOf(control);
  const alike = [...controls].filter(([other, each]) => actionOf(other) === action && listOf(each) === list).map(([, each]) => each);
  const cards = within ? [...within.querySelectorAll(".card")] : [];
  const card = control.closest(".card");
  return { action, list, at: alike.indexOf(control), card: card ? cards.indexOf(card) : -1 };
}

// Where the keyboard goes when the control it was on is gone, as after Wis
// (H1 of the UI review of 3.9a): the same action in the row that took its
// place, or in the row before where it was the last of its list, and where
// no row of that list is left, the heading of its card, or else the first
// heading that is left. Never the page: a keyboard or a screen reader loses
// its way there.
function landing(controls: ReadonlyMap<string, HTMLElement>, place: Place, within: HTMLElement | undefined): HTMLElement | null {
  const alike = [...controls].filter(([key, each]) => actionOf(key) === place.action && listOf(each) === place.list && !off(each)).map(([, each]) => each);
  const row = alike[Math.min(place.at, alike.length - 1)];
  if (row) return row;
  if (!within) return null;
  const card = within.querySelectorAll(".card")[place.card];
  const heading = card?.querySelector<HTMLElement>("h2, h3") ?? within.querySelector<HTMLElement>("h2, h3");
  // A heading takes the focus from a script, not from Tab.
  heading?.setAttribute("tabindex", "-1");
  return heading ?? null;
}

// The control of a list the keyboard is on, held with where it stands now:
// the keyboard can follow it after the list is drawn anew, also when the
// list was drawn once more meanwhile. Null for a control of no list.
export function heldAt(controls: ReadonlyMap<string, HTMLElement>, control: Element | null, within?: HTMLElement): (Held & { key: string }) | null {
  const key = [...controls].find(([, each]) => each === control)?.[0];
  return key === undefined ? null : { key, place: placeOf(controls, key, within) };
}

// Draws a list anew and keeps the keyboard where it was: for a change the
// visitor did not make, such as a write of another screen that ends late,
// and after Wis. Every control of the list is a new element after the
// drawing, so the screen names its controls by a key that says what each is
// for: the id of a ride and its action ("r1 wipe"), or a word of its own
// for what is of no row ("next"). The control with the key that had the
// focus gets it back, whatever row it stands in by then; gone, the keyboard
// goes to the same action of the row that took its place (landing). The
// drawing hears which key it is, to leaf to the part of the list that holds
// it. A focus elsewhere on the page is left alone.
// The heading of a list the keyboard landed on, as after the last row of the
// list went, held by the card it heads: the keyboard finds the heading of that
// card again once the list is drawn anew, as when a phone turns while the
// message of the wipe has the keyboard (Codex on #104). Null for anything
// else.
export function heldHeading(heading: Element | null, within?: HTMLElement): Held | null {
  if (!heading || !within?.contains(heading) || !/^H[23]$/.test(heading.tagName)) return null;
  const card = heading.closest(".card");
  return { key: null, place: { action: "", list: "", at: 0, card: card ? [...within.querySelectorAll(".card")].indexOf(card) : -1 } };
}

// The controls of a block that has no map of its own for them, such as a
// screen of figures: each by the key it carries, else its address, else its
// words, so that the keyboard comes back to the same control once the block
// is drawn anew. Never by its place: a first ride put stops before the
// rewards, and the keyboard moved from a reward to a stop (CodeRabbit on the
// repair). Two with the same name count on.
export function controlsIn(block: HTMLElement): ReadonlyMap<string, HTMLElement> {
  const controls = new Map<string, HTMLElement>();
  for (const control of block.querySelectorAll<HTMLElement>("button, a[href], input")) {
    const name = control.getAttribute("data-key") ?? control.getAttribute("href") ?? control.textContent ?? "";
    let key = name;
    for (let more = 2; controls.has(key); more++) key = `${name} ${String(more)}`;
    controls.set(key, control);
  }
  return controls;
}

export function keepingFocus(
  controls: () => ReadonlyMap<string, HTMLElement>,
  draw: (held: string | null) => void,
  { held: given, within }: KeepingFocusOptions = {},
): void {
  const before = controls();
  const named = given ?? document.activeElement;
  const holding =
    typeof named === "string" ? { key: named, place: placeOf(before, named, within) } : named instanceof Element || named === null ? heldAt(before, named, within) : named;
  const held = holding?.key ?? null;
  const place = holding?.place ?? null;
  draw(held);
  if (held === null && place === null) return;
  const after = controls();
  const found = held === null ? undefined : after.get(held);
  const target = found && !off(found) ? found : place ? landing(after, place, within) : null;
  target?.focus();
}

// An action of a row of a list, as Wis, Bewerk or Terugrit: a compact text
// button, or a link where it opens another screen, the same on every list.
// Its name says which row it is for, for a screen reader: "Wis de rit van
// 21 december om 07:42" (L7 of the UI review of 3.9a).
export const rowButton = ({ label, name, onClick, disabled = false }: { label: string; name: string; onClick: (event: MouseEvent) => void; disabled?: boolean }): HTMLButtonElement =>
  button({ label, name, kind: "text", size: "compact", disabled, onClick });

export const rowLink = ({ label, name, href }: { label: string; name: string; href: string }): HTMLAnchorElement =>
  buttonLink({ label, name, href, kind: "text", size: "compact" });

// The keyboard stays on the control that was used, as Volgende of the pager
// or Omhoog of a stop that moved; where that one is off now, since there is
// nothing further that way, on the other way. Never the page.
export function focusStays(used: HTMLButtonElement | undefined, otherWay: HTMLButtonElement | undefined): void {
  (used && !used.disabled ? used : otherWay)?.focus();
}

export interface PagerOptions {
  // What is leafed through: "Bladeren door de ritten".
  label: string;
  // Where the list stands: "1 tot 8 van 23".
  position: string;
  // Without onClick there is nothing further that way: the button is off,
  // and stays in its place.
  previous: { label: string; onClick?: (() => void) | undefined };
  next: { label: string; onClick?: (() => void) | undefined };
}

export interface Pager {
  root: HTMLElement;
  previous: HTMLButtonElement;
  next: HTMLButtonElement;
}

// Leafs through a long list a part at a time: back, where it stands, on.
export function pager({ label, position, previous, next }: PagerOptions): Pager {
  const side = (way: PagerOptions["previous"]) =>
    button({ label: way.label, kind: "secondary", size: "compact", disabled: !way.onClick, ...(way.onClick ? { onClick: way.onClick } : {}) });
  const [back, on] = [side(previous), side(next)];
  return {
    root: el("nav", { class: "pager", attrs: { "aria-label": label } }, back, el("p", { class: "pager__position", attrs: { role: "status" } }, position), on),
    previous: back,
    next: on,
  };
}

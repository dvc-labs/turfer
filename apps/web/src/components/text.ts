// Text and the plainest ways to set blocks together: a paragraph, the small
// label above a title, a hint, a link, a sign, a stack, columns, a row and a
// region.
import { el } from "../dom.ts";

type Content = string | (Node | string)[];
const children = (content: Content) => (typeof content === "string" ? [content] : content);

export function text(content: Content, { soft = false }: { soft?: boolean } = {}): HTMLParagraphElement {
  return el("p", { class: soft ? "text text--soft" : "text" }, ...children(content));
}

// The small label in capitals above a title or a group.
export function label(content: string): HTMLParagraphElement {
  return el("p", { class: "label" }, content);
}

// Small print under a field or a block. A hint that changes while someone
// types, such as a distance that was worked out, is announced politely.
export function hint(content: Content, { live = false }: { live?: boolean } = {}): HTMLParagraphElement {
  return el("p", { class: "hint", attrs: live ? { role: "status" } : {} }, ...children(content));
}

// How long a live hint waits for its changes to pause before it is said.
const settleMs = 1_000;
const settling = new WeakMap<HTMLParagraphElement, ReturnType<typeof setTimeout>>();

// Gives a hint new words, or none: a screen never writes in the element
// itself. A live hint shows the new words at once and says them once the
// changes pause: the count of the stops found, or the arrival while the
// departure is typed, was said at every key (L6 of the UI review of 3.9a).
// It keeps quiet meanwhile (aria-live off), then speaks again and puts the
// same words in once more, which a screen reader says once.
export function setHint(target: HTMLParagraphElement, content: Content): void {
  target.replaceChildren(...children(content));
  if (target.getAttribute("role") !== "status") return;
  target.setAttribute("aria-live", "off");
  clearTimeout(settling.get(target));
  settling.set(
    target,
    setTimeout(() => {
      target.setAttribute("aria-live", "polite");
      target.replaceChildren(...target.childNodes);
    }, settleMs),
  );
}

export interface LinkOptions {
  label: string;
  href: string;
  // Another site learns nothing about where the visitor came from.
  external?: boolean;
}

export function link({ label: content, href, external = false }: LinkOptions): HTMLAnchorElement {
  return el("a", { class: "link", attrs: { href, ...(external ? { rel: "noopener noreferrer" } : {}) } }, content);
}

// Blocks under each other, with the same space between them everywhere.
export function stack(content: (Node | null | false)[]): HTMLDivElement {
  return el("div", { class: "stack" }, ...content);
}

// Whole blocks side by side as soon as two of them fit, such as a form next
// to a list: a wide screen is used, a phone keeps one column.
// A screen may show more where there is room: onColumns tells it how many
// columns stand side by side, once the block is in the page and whenever
// that changes, as when a phone is turned. It counts the columns that fit,
// also where fewer blocks stand in them, as the third column of a wide
// screen (wish (d)).
// Narrow columns (size "narrow") hold smaller cards; pairs of them (size
// "pairs", each a block of narrow columns) stand side by side once both
// pairs fit, so four cards stand in a row or two by two, never three and
// one (wish (d), Beslissingen 2026-12-30).
export function columns(
  content: (Node | null | false)[],
  { onColumns, size = "regular" }: { onColumns?: (count: number) => void; size?: "regular" | "narrow" | "pairs" } = {},
): HTMLDivElement {
  const root = el("div", { class: size === "regular" ? "columns" : `columns columns--${size}` }, ...content);
  if (onColumns) {
    let told = 0;
    const tell = () => {
      // The tracks the grid made: one width per column. None while the
      // block is not in the page.
      const count = getComputedStyle(root).gridTemplateColumns.split(" ").filter(Boolean).length;
      if (count === 0 || count === told) return;
      told = count;
      onColumns(count);
    };
    // First once the screen that made the block has put it in the page,
    // before anything is painted. Later changes come in the next frame: a
    // screen that draws anew while the browser is still measuring makes the
    // browser complain.
    queueMicrotask(tell);
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => requestAnimationFrame(tell)).observe(root);
  }
  return root;
}

// Small blocks side by side, on a new line when the screen is narrow.
export function row(content: (Node | null | false)[]): HTMLDivElement {
  return el("div", { class: "row" }, ...content);
}

export interface Region {
  root: HTMLDivElement;
  show: (content: (Node | null | false)[]) => void;
}

// A place in a screen whose content changes while the screen stays, such as
// a list that is filtered or a choice that only a new line needs. It has no
// box of its own: what is in it stands in the layout around it, and an empty
// one leaves no gap.
export function region(content: (Node | null | false)[] = []): Region {
  const root = el("div", { class: "region" });
  const show = (next: (Node | null | false)[]) => root.replaceChildren(...next.filter((node): node is Node => Boolean(node)));
  show(content);
  return { root, show };
}

// A sign for the eye that a screen reader says in words, such as the arrow
// between two stops, said as "naar".
export function sign(shown: string, said: string): HTMLSpanElement {
  return el("span", {}, el("span", { class: "sign__shown", attrs: { "aria-hidden": "true" } }, shown), el("span", { class: "visually-hidden" }, said));
}

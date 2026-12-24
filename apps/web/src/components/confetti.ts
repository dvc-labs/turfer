// A moment of cheer when a pass reaches a milestone, as in the artefact: flat
// pieces in Turfer's colours fall over the page for a few seconds. Only for
// who does not mind motion; hidden from a screen reader, for whom the
// message that comes with it says what happened.
import { el } from "../dom.ts";

const pieces = 44;
// As long as the slowest piece falls, in milliseconds.
const shown = 3400;

let timer: ReturnType<typeof setTimeout> | undefined;

export function celebrate(): void {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelector(".confetti")?.remove();
  clearTimeout(timer);
  const shower = el(
    "div",
    { class: "confetti", attrs: { "aria-hidden": "true" } },
    ...Array.from({ length: pieces }, (_, index) => {
      // Shares, not sizes: the stylesheet turns them into a place, a delay
      // and a drift with the variables of the scale.
      const piece = el("span", { class: `confetti__piece confetti__piece--${String(index % 4)}` });
      piece.style.setProperty("--confetti-x", Math.random().toFixed(3));
      piece.style.setProperty("--confetti-delay", Math.random().toFixed(3));
      piece.style.setProperty("--confetti-drift", (Math.random() * 2 - 1).toFixed(3));
      return piece;
    }),
  );
  document.body.append(shower);
  timer = setTimeout(() => shower.remove(), shown);
}

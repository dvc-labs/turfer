// The line of the payback screen, as in the artefact: a stop per ride, in
// rows of five, the stops the bus passed in the accent, the milestones named
// under their stop, and the bus at the last stop it reached. The bus is drawn
// with blocks of colour, flat like the rest. The picture is for the eye; one
// sentence says the same to a screen reader.
import { el } from "../dom.ts";

export interface RouteLineOptions {
  // A multiple of five.
  stops: number;
  // Rides so far: the bus stands at that stop, at most at the last one.
  reached: number;
  marks: readonly { at: number; label: string }[];
  summary: string;
}

function bus(waiting: boolean): HTMLElement {
  return el(
    "span",
    { class: waiting ? "route-line__bus route-line__bus--waiting" : "route-line__bus" },
    el("span", { class: "route-line__window" }),
    el("span", { class: "route-line__window" }),
    el("span", { class: "route-line__window" }),
  );
}

export function routeLine({ stops, reached, marks, summary }: RouteLineOptions): HTMLElement {
  const at = Math.max(1, Math.min(stops, reached));
  const stopsList = el(
    "ol",
    { class: "route-line__stops", attrs: { "aria-hidden": "true" } },
    ...Array.from({ length: stops }, (_, index) => {
      const number = index + 1;
      const mark = marks.find((candidate) => candidate.at === number);
      const classes = ["route-line__stop", number <= reached && "route-line__stop--done", mark && "route-line__stop--milestone"];
      return el(
        "li",
        { class: classes.filter(Boolean).join(" ") },
        number === at ? bus(reached === 0) : null,
        el("span", { class: "route-line__dot" }, String(number)),
        mark ? el("span", { class: "route-line__mark" }, mark.label) : null,
      );
    }),
  );
  return el("div", { class: "route-line" }, el("p", { class: "visually-hidden" }, summary), stopsList);
}

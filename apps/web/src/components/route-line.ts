// The line of the payback screen, as in the artefact: a stop per ride, in
// rows of five, the stops the bus passed in the accent, the milestones named
// under their stop, and the bus at the last stop it reached. The picture is
// for the eye; one sentence says the same to a screen reader.
//
// The bus is the one of the artefact (wish (e) of the UI review of 3.9a,
// Beslissingen 2026-12-31), drawn anew by Turfer, flat, in the colours of the
// theme: a body, four windows, a band and two wheels. It rocks gently, and it
// drives on from the stop where it stood when the screen was last on show
// (`from`, which the screen remembers): stop by stop, slowing down at each,
// also round the end of a row, and each stop pops as the bus reaches it. It
// first went in a straight line, from stop 4 straight down to stop 9, and the
// stops popped out of step with it (CodeRabbit on #108). Nothing moves for
// who asked for less motion: the stylesheet moves it only for who does not
// mind, and the line sets nothing off for anyone else.
import { el, svg } from "../dom.ts";

export interface RouteLineOptions {
  // A multiple of five.
  stops: number;
  // Rides so far: the bus stands at that stop, at most at the last one.
  reached: number;
  marks: readonly { at: number; label: string }[];
  summary: string;
  // The rides at the last visit, if the screen knows them: with more rides
  // now, the bus drives on from there.
  from?: number;
}

// Drawn on a grid of 48 by 28, as large as the artefact's bus on the screen.
function bus(waiting: boolean): HTMLElement {
  const wheels = [12, 36];
  return el(
    "span",
    { class: waiting ? "route-line__bus route-line__bus--waiting" : "route-line__bus" },
    svg(
      "svg",
      { class: "route-line__drawing", attrs: { viewBox: "0 0 48 28", "aria-hidden": "true", focusable: "false" } },
      svg("rect", { class: "route-line__body", attrs: { x: "2", y: "2", width: "44", height: "19", rx: "5" } }),
      ...[6, 16, 26, 36].map((x) => svg("rect", { class: "route-line__window", attrs: { x: String(x), y: "6", width: "7", height: "7", rx: "1.5" } })),
      svg("rect", { class: "route-line__band", attrs: { x: "2", y: "15", width: "44", height: "2" } }),
      ...wheels.map((cx) => svg("circle", { class: "route-line__wheel", attrs: { cx: String(cx), cy: "22", r: "4" } })),
      ...wheels.map((cx) => svg("circle", { class: "route-line__hub", attrs: { cx: String(cx), cy: "22", r: "1.5" } })),
    ),
  );
}

const lessMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

// A long drive takes as long as six stops: past six, each stretch is shorter.
const longest = 6;

export function routeLine({ stops, reached, marks, summary, from }: RouteLineOptions): HTMLElement {
  const at = Math.max(1, Math.min(stops, reached));
  // The stops reached since the last visit, on the line: each pops in turn.
  const first = from === undefined ? stops + 1 : Math.max(0, from) + 1;
  const passed = Array.from({ length: Math.max(0, Math.min(reached, stops) - first + 1) }, (_, index) => first + index);
  const moving = passed.length > 0 && !lessMotion();
  const fromAt = Math.max(1, Math.min(stops, from ?? at));
  // The stops it drives to, in turn. A stop passed that it does not drive
  // to, stop 1 after the first ride, pops at once.
  const hops = Array.from({ length: Math.max(0, at - fromAt) }, (_, index) => fromAt + index + 1);
  const drives = moving && hops.length > 0;

  const theBus = bus(reached === 0);
  // Out of sight until it is set off from where it stood: drawn where it
  // stands now, it would show there for a moment first.
  if (drives) theBus.classList.add("route-line__bus--setting-off");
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
        number === at ? theBus : null,
        el("span", { class: "route-line__dot" }, String(number)),
        mark ? el("span", { class: "route-line__mark" }, mark.label) : null,
      );
    }),
  );
  const root = el("div", { class: "route-line" }, el("p", { class: "visually-hidden" }, summary), stopsList);

  const pop = (number: number) => stopsList.children[number - 1]?.classList.add("route-line__stop--pop");
  if (moving) {
    // Once the page stands, the stops are where they are drawn. The bus
    // stands at the stop it reached; each stretch moves it from where one
    // stop is to where the next is, measured from there. A line that is not
    // on show by then, as one drawn anew, stands where it is.
    requestAnimationFrame(() => {
      theBus.classList.remove("route-line__bus--setting-off");
      if (!root.isConnected) return;
      for (const number of passed) if (!hops.includes(number)) pop(number);
      if (!drives) return;
      const dot = (number: number) => stopsList.children[number - 1]?.querySelector(".route-line__dot")?.getBoundingClientRect();
      const end = dot(at);
      const offset = (number: number) => {
        const here = dot(number);
        return here && end ? [here.left - end.left, here.top - end.top] : [0, 0];
      };
      const places = [fromAt, ...hops].map(offset);
      theBus.style.setProperty("--hop-share", String(Math.min(1, longest / hops.length)));
      let stretch = 0;
      const drive = () => {
        const [fromX = 0, fromY = 0] = places[stretch] ?? [];
        const [toX = 0, toY = 0] = places[stretch + 1] ?? [];
        theBus.style.setProperty("--hop-from-x", `${String(fromX)}px`);
        theBus.style.setProperty("--hop-from-y", `${String(fromY)}px`);
        theBus.style.setProperty("--hop-to-x", `${String(toX)}px`);
        theBus.style.setProperty("--hop-to-y", `${String(toY)}px`);
        // Again from the start: a class that comes back starts its
        // animation anew only after the browser saw it go.
        theBus.classList.remove("route-line__bus--driving");
        void theBus.offsetWidth;
        theBus.classList.add("route-line__bus--driving");
      };
      // At a stop: it pops, and the bus drives on to the next. A drive the
      // browser breaks off, as when the page is hidden, ends where the bus
      // stands, and every stop it passed pops.
      theBus.addEventListener("animationend", (event) => {
        if (event.target !== theBus || !theBus.classList.contains("route-line__bus--driving")) return;
        pop(hops[stretch] ?? at);
        stretch += 1;
        if (stretch < hops.length) drive();
        else theBus.classList.remove("route-line__bus--driving");
      });
      theBus.addEventListener("animationcancel", (event) => {
        if (event.target !== theBus || !theBus.classList.contains("route-line__bus--driving")) return;
        theBus.classList.remove("route-line__bus--driving");
        for (const number of hops.slice(stretch)) pop(number);
        stretch = hops.length;
      });
      drive();
    });
  }
  return root;
}

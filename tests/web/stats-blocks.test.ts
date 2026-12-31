// @vitest-environment happy-dom
// The blocks of the statistics and payback screens: bars per line, the line
// with its stops and the bus that drives along it, and confetti for a
// milestone. Each says to a screen reader what the eye sees.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bars } from "../../apps/web/src/components/bars.ts";
import { celebrate } from "../../apps/web/src/components/confetti.ts";
import { lineBadge } from "../../apps/web/src/components/line-badge.ts";
import { routeLine } from "../../apps/web/src/components/route-line.ts";

beforeEach(() => document.body.replaceChildren());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("bars", () => {
  const rows = [
    { lead: lineBadge({ line: "3", name: "Lijn 3" }), value: 9, max: 9, text: "9×" },
    { lead: lineBadge({ line: "19", name: "Lijn 19" }), value: 6, max: 9, text: "6×" },
    { lead: "Teststad", value: 0, max: 9, text: "0×" },
  ];

  it("is a named list, one row per item with its lead, its bar and its count", () => {
    const list = bars({ label: "Lijnen", rows });

    expect(list.tagName).toBe("UL");
    expect(list.getAttribute("aria-label")).toBe("Lijnen");
    expect([...list.children].map((row) => row.textContent)).toEqual(["3Lijn 39×", "19Lijn 196×", "Teststad0×"]);
  });

  // The bar is for the eye; the count says the same in words.
  it("draws each bar as a share of the largest, hidden from a screen reader", () => {
    const list = bars({ label: "Lijnen", rows });
    const fills = [...list.querySelectorAll<HTMLElement>(".bars__bar")];

    expect(fills.map((bar) => bar.style.getPropertyValue("--progress"))).toEqual(["100%", "67%", "0%"]);
    expect(fills.every((bar) => bar.getAttribute("aria-hidden") === "true")).toBe(true);
  });

  it("draws late rides in the colour of late", () => {
    expect(bars({ label: "Stiptheid", rows, tone: "late" }).className).toBe("bars bars--late");
    expect(bars({ label: "Lijnen", rows }).className).toBe("bars");
  });

  it("never draws past the end, nor from nothing", () => {
    const list = bars({ label: "Lijnen", rows: [{ lead: "a", value: 12, max: 9, text: "12" }, { lead: "b", value: 3, max: 0, text: "3" }] });

    expect([...list.querySelectorAll<HTMLElement>(".bars__bar")].map((bar) => bar.style.getPropertyValue("--progress"))).toEqual(["100%", "0%"]);
  });
});

describe("the line with its stops", () => {
  const line = (reached: number, stops = 15) =>
    routeLine({
      stops,
      reached,
      marks: [
        { at: 8, label: "Minimum" },
        { at: 12, label: "Terugverdiend" },
      ],
      summary: `${String(reached)} van ${String(stops)} haltes`,
    });
  const stopsOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(".route-line__stop")];

  it("has a stop per ride, numbered, in rows of five", () => {
    const root = line(3);

    expect(stopsOf(root).map((stop) => stop.querySelector(".route-line__dot")?.textContent)).toEqual(
      Array.from({ length: 15 }, (_, at) => String(at + 1)),
    );
    expect(root.querySelector(".route-line__stops")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("says in words how far the bus is", () => {
    expect(line(3).querySelector(".visually-hidden")?.textContent).toBe("3 van 15 haltes");
  });

  it("colours the stops the bus passed, and names the milestones under their stop", () => {
    const root = line(9);

    expect(stopsOf(root).map((stop) => stop.classList.contains("route-line__stop--done"))).toEqual(
      Array.from({ length: 15 }, (_, at) => at < 9),
    );
    expect(texts(root, ".route-line__mark")).toEqual(["Minimum", "Terugverdiend"]);
    expect(stopsOf(root)[7]?.classList.contains("route-line__stop--milestone")).toBe(true);
    expect(stopsOf(root)[11]?.querySelector(".route-line__mark")?.textContent).toBe("Terugverdiend");
  });

  // The bus stands at the last stop it reached, waits at the first before
  // the first ride, and stays at the end of the line after it.
  it.each([
    [0, 1, true],
    [1, 1, false],
    [9, 9, false],
    [20, 15, false],
  ])("puts the bus after %i rides at stop %i", (reached, at, waiting) => {
    const root = line(reached);
    const bus = root.querySelector(".route-line__bus");

    expect(bus?.closest(".route-line__stop")).toBe(stopsOf(root)[at - 1]);
    expect(bus?.classList.contains("route-line__bus--waiting")).toBe(waiting);
    expect(root.querySelectorAll(".route-line__bus")).toHaveLength(1);
  });
});

// The bus as in the artefact (wish (e) of the UI review of 3.9a,
// Beslissingen 2026-12-31): drawn anew by Turfer with a body, four windows,
// a band and two wheels, rocking gently. It drives on from the stop where it
// stood at the last visit, stop by stop, also round the end of a row, and
// each stop pops as the bus reaches it (CodeRabbit on #108: it went in a
// straight line, and the stops popped out of step). Nothing moves for who
// asked for less motion.
describe("the bus on the line", () => {
  const motion = (reduced: boolean) =>
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") ? reduced : !reduced, media: query }));
  const drawn = (reached: number, from?: number, stops = 15) => {
    const root = routeLine({ stops, reached, marks: [], summary: "", ...(from === undefined ? {} : { from }) });
    document.body.replaceChildren(root);
    return root;
  };
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const popped = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(".route-line__stop--pop .route-line__dot")].map((dot) => dot.textContent);
  const busOf = (root: HTMLElement) => root.querySelector<HTMLElement>(".route-line__bus");
  // The browser says that one stretch of the drive is done.
  const arrives = (root: HTMLElement, kind = "animationend") => busOf(root)?.dispatchEvent(new Event(kind));
  const hop = (root: HTMLElement) => ["--hop-from-x", "--hop-from-y", "--hop-to-x", "--hop-to-y"].map((name) => busOf(root)?.style.getPropertyValue(name));

  afterEach(() => vi.unstubAllGlobals());

  it("is drawn by Turfer: a body, four windows, a band and two wheels, for the eye only", () => {
    motion(false);
    const bus = drawn(3).querySelector(".route-line__bus");
    const drawing = bus?.querySelector("svg");

    expect(drawing?.getAttribute("aria-hidden")).toBe("true");
    expect(drawing?.getAttribute("focusable")).toBe("false");
    expect(drawing?.querySelectorAll(".route-line__body")).toHaveLength(1);
    expect(drawing?.querySelectorAll(".route-line__window")).toHaveLength(4);
    expect(drawing?.querySelectorAll(".route-line__band")).toHaveLength(1);
    expect(drawing?.querySelectorAll(".route-line__wheel")).toHaveLength(2);
    expect(drawing?.querySelectorAll(".route-line__hub")).toHaveLength(2);
  });

  it("drives on from the stop of the last visit, stop by stop, and pops each stop as it reaches it", async () => {
    motion(false);
    const root = drawn(9, 6);
    const bus = busOf(root);
    // Out of sight until it is set off from where it stood.
    expect(bus?.classList.contains("route-line__bus--setting-off")).toBe(true);
    await frame();

    expect(bus?.classList.contains("route-line__bus--setting-off")).toBe(false);
    expect(bus?.classList.contains("route-line__bus--driving")).toBe(true);
    expect(bus?.style.getPropertyValue("--hop-share")).toBe("1");
    for (const value of hop(root)) expect(value).toMatch(/^-?\d+(\.\d+)?px$/);
    expect(popped(root)).toEqual([]);

    arrives(root);
    expect(popped(root)).toEqual(["7"]);
    expect(bus?.classList.contains("route-line__bus--driving")).toBe(true);
    arrives(root);
    expect(popped(root)).toEqual(["7", "8"]);
    // The last stretch ends where the bus stands: no offset left.
    expect(hop(root).slice(2)).toEqual(["0px", "0px"]);
    arrives(root);
    expect(popped(root)).toEqual(["7", "8", "9"]);
    expect(bus?.classList.contains("route-line__bus--driving")).toBe(false);
  });

  // Each stretch starts where the one before ended: from stop 4 to 9 it goes
  // along the row to 5, round to 6 and on, never straight down. The stops
  // stand as the stylesheet sets them, five in a row: here 60 px apart, and
  // rows 80 px apart.
  it("goes along every stop on the way, also round the end of a row", async () => {
    motion(false);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const number = Number(this.classList.contains("route-line__dot") ? this.textContent : 0);
      const left = ((number - 1) % 5) * 60;
      const top = Math.floor((number - 1) / 5) * 80;
      return { left, top, right: left + 32, bottom: top + 32, width: 32, height: 32, x: left, y: top, toJSON: () => ({}) } as DOMRect;
    });
    const root = drawn(9, 4);
    await frame();
    const stretches = [hop(root)];
    for (let n = 0; n < 4; n++) {
      arrives(root);
      stretches.push(hop(root));
    }
    vi.restoreAllMocks();

    // Each from where the stop was to where the next one is, measured from
    // stop 9, where the bus stands.
    expect(stretches).toEqual([
      ["0px", "-80px", "60px", "-80px"],
      ["60px", "-80px", "-180px", "0px"],
      ["-180px", "0px", "-120px", "0px"],
      ["-120px", "0px", "-60px", "0px"],
      ["-60px", "0px", "0px", "0px"],
    ]);
  });

  it("drives faster past six stops, so that a long drive takes as long as six stops", async () => {
    motion(false);
    const root = drawn(15, 3);
    await frame();

    expect(busOf(root)?.style.getPropertyValue("--hop-share")).toBe("0.5");
  });

  it("drives only to the end of the line, also past it", async () => {
    motion(false);
    const root = drawn(20, 13);
    await frame();
    arrives(root);
    arrives(root);

    expect(popped(root)).toEqual(["14", "15"]);
    expect(root.querySelector(".route-line__bus--driving")).toBeNull();
  });

  // The first ride: the bus waited at stop 1 and stands there still, no
  // longer faded; the stop pops, but there is nowhere to drive from.
  it("pops the first stop after the first ride, without driving", async () => {
    motion(false);
    const root = drawn(1, 0);
    await frame();

    expect(root.querySelector(".route-line__bus--driving, .route-line__bus--setting-off")).toBeNull();
    expect(popped(root)).toEqual(["1"]);
  });

  // A drive the browser breaks off, as when the page is hidden: the bus
  // stands at its stop, and every stop it passed pops.
  it("stands at its stop and pops the rest once the drive is broken off", async () => {
    motion(false);
    const root = drawn(9, 6);
    await frame();
    arrives(root, "animationcancel");

    expect(root.querySelector(".route-line__bus--driving")).toBeNull();
    expect(popped(root)).toEqual(["7", "8", "9"]);
  });

  it.each([
    ["on a first visit", 9, undefined],
    ["when no ride came in", 9, 9],
    ["when there are fewer rides", 9, 12],
    ["past the end of the line, where it already stood", 20, 16],
  ])("stands where it is %s", async (_, reached, from) => {
    motion(false);
    const root = drawn(reached, from);
    await frame();

    expect(root.querySelector(".route-line__bus--driving, .route-line__bus--setting-off")).toBeNull();
    expect(popped(root)).toEqual([]);
  });

  it("stays still for who asked for less motion", async () => {
    motion(true);
    const root = drawn(9, 6);
    await frame();

    expect(root.querySelector(".route-line__bus--driving, .route-line__bus--setting-off")).toBeNull();
    expect(popped(root)).toEqual([]);
  });

  // A line that is drawn again before it is on show, as when the screen is
  // drawn anew: nothing to measure, so it stands where it is.
  it("stands where it is when it is not on show once it can set off", async () => {
    motion(false);
    const root = routeLine({ stops: 15, reached: 9, marks: [], summary: "", from: 6 });
    await frame();

    expect(root.querySelector(".route-line__bus--driving, .route-line__bus--setting-off")).toBeNull();
  });
});

describe("confetti", () => {
  const motion = (reduced: boolean) =>
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") ? reduced : !reduced, media: query }));

  it("rains a moment in the colours of Turfer, hidden from a screen reader, and clears itself", () => {
    vi.useFakeTimers();
    motion(false);
    celebrate();
    const shower = document.querySelector<HTMLElement>(".confetti");

    expect(shower?.getAttribute("aria-hidden")).toBe("true");
    expect(shower?.children.length).toBeGreaterThan(20);
    // Each piece falls in its own place: a share of the width, never a size.
    const piece = shower?.children[0] as HTMLElement | undefined;
    expect(piece?.style.getPropertyValue("--confetti-x")).toMatch(/^[01](\.\d+)?$/);
    vi.advanceTimersByTime(4000);
    expect(document.querySelector(".confetti")).toBeNull();
  });

  it("stays away for who asked for less motion", () => {
    motion(true);
    celebrate();

    expect(document.querySelector(".confetti")).toBeNull();
  });

  it("never rains twice at once", () => {
    motion(false);
    celebrate();
    celebrate();

    expect(document.querySelectorAll(".confetti")).toHaveLength(1);
  });
});

function texts(root: ParentNode, selector: string) {
  return [...root.querySelectorAll(selector)].map((element) => element.textContent);
}

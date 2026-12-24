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

// The tiles of the statistics screen, each module against what the artefact
// showed for the same made-up rides (tests/core/golden.json, statistics
// shown). The figures come from packages/core; a tile only rounds and words
// them. After the ten of the artefact come the tiles of Turfer itself.
import { inPass, rideStatistics } from "@turfer/core";
import { createTranslator } from "@turfer/i18n";
import { describe, expect, it } from "vitest";
import { type TileFacts, statTiles } from "../../apps/web/src/stat-tiles.ts";
import golden from "../core/golden.json" with { type: "json" };
import { lineId, passes, rides, rows, stopId } from "../core/fixture.ts";

const { t } = createTranslator("nl");
const names = new Map<string, string>();
for (const [, , line, from, to] of rows) {
  names.set(lineId(line), line);
  names.set(stopId(from), from);
  names.set(stopId(to), to);
}

// As in the account of the golden test: a line whose number starts with T
// is a tram.
const modeOf = (id: string) => {
  const name = names.get(id);
  return name === undefined ? undefined : name.startsWith("T") ? ("tram" as const) : ("bus" as const);
};

function factsOf(chosen: typeof rides): TileFacts {
  return {
    t,
    locale: "nl",
    stats: rideStatistics(chosen),
    lineName: (id) => names.get(id) ?? "?",
    lineMode: modeOf,
    rideStops: (id) => {
      const ride = chosen.find((candidate) => candidate.id === id);
      return ride ? { from: names.get(ride.from_stop_id) ?? "?", to: names.get(ride.to_stop_id) ?? "?" } : null;
    },
  };
}

const facts = factsOf(rides.filter((ride) => inPass(passes.basic, ride.service_date)));
const shown = golden.statistics.shown as Record<string, string>;
const artefact = statTiles.slice(0, Object.keys(shown).length);

describe("the tiles of the statistics", () => {
  it("are the ten of the artefact, in its order, and then those of Turfer", () => {
    expect(artefact.map((tile) => t(tile.label))).toEqual(Object.keys(shown));
    expect(statTiles.slice(artefact.length).map((tile) => t(tile.label))).toEqual(["Met de bus", "Met de tram"]);
  });

  // Step 6.3b keeps the order and the hidden tiles of a Turfer by these ids:
  // a tile renamed would lose its place. A new tile gets a new id.
  it("keep their ids", () => {
    expect(statTiles.map((tile) => tile.id)).toEqual([
      "total-time",
      "total-distance",
      "average-ride",
      "longest-ride",
      "farthest-ride",
      "speed",
      "on-time",
      "average-delay",
      "total-delay",
      "top-line",
      "by-bus",
      "by-tram",
    ]);
  });

  it.each(artefact.map((tile) => [tile.id, tile] as const))("show what the artefact showed: %s", (_id, tile) => {
    expect(tile.show(facts).value).toBe(shown[t(tile.label)]);
  });

  it("say how many rides a figure counts, and name a ride by its stops", () => {
    const detail = (id: string) => statTiles.find((tile) => tile.id === id)?.show(facts).detail;

    expect(detail("total-time")).toBe("26 van 29 keer opgestapt met tijden");
    expect(detail("total-distance")).toBe("26 van 29 keer opgestapt met km");
    expect(detail("average-ride")).toBe("6,7 km gemiddeld");
    expect(detail("longest-ride")).toEqual({ from: "Haven", to: "Molenwijk" });
    expect(detail("on-time")).toBe("4 van 17 keer opgestapt met ingevulde vertraging");
    expect(detail("average-delay")).toBe("bij 13 vertraagde ritten, max +12 min");
    expect(detail("total-delay")).toBe("gemiddeld +3,9 min per rit");
    expect(detail("top-line")).toBe("9×");
  });

  // 27 of the 29 rides of the pass are on a bus line, 2 on tram T2.
  it("count the rides by bus and by tram, with their share", () => {
    const shownBy = (id: string) => statTiles.find((tile) => tile.id === id)?.show(facts);

    expect(shownBy("by-bus")).toEqual({ value: "27", detail: "93% van je ritten" });
    expect(shownBy("by-tram")).toEqual({ value: "2", detail: "7% van je ritten" });
  });

  // The share is of all rides: one whose line is gone counts for neither
  // mode, but still among the rides.
  it("give the share of all rides, also when a line is gone", () => {
    const gone = { ...facts, lineMode: (id: string) => (names.get(id) === "T2" ? undefined : modeOf(id)) };

    expect(statTiles.find((tile) => tile.id === "by-bus")?.show(gone)).toEqual({ value: "27", detail: "93% van je ritten" });
    expect(statTiles.find((tile) => tile.id === "by-tram")?.show(gone)).toEqual({ value: "0", detail: "0% van je ritten" });
  });

  it("show 0 for a mode without rides", () => {
    const busOnly = factsOf(rides.filter((ride) => !(names.get(ride.line_id) ?? "").startsWith("T")).slice(0, 4));

    expect(statTiles.find((tile) => tile.id === "by-tram")?.show(busOnly)).toEqual({ value: "0", detail: "0% van je ritten" });
  });

  it("show a dash and what to fill in, without rides", () => {
    const empty = factsOf([]);

    expect(statTiles.map((tile) => tile.show(empty).value)).toEqual(Array.from({ length: statTiles.length }, () => "–"));
    expect(statTiles.find((tile) => tile.id === "total-time")?.show(empty).detail).toBe("vul vertrek en aankomst in");
    expect(statTiles.find((tile) => tile.id === "on-time")?.show(empty).detail).toBe("vul vertragingen in");
  });

  // Delays known, none late: no average of late rides, but no dash either.
  it("show 0 min of delay when every known delay was on time", () => {
    const onTime = factsOf(rides.slice(0, 1).map((ride) => ({ ...ride, departure_delay_min: 0, arrival_delay_min: 0 })));

    expect(statTiles.find((tile) => tile.id === "average-delay")?.show(onTime).value).toBe("0 min");
    expect(statTiles.find((tile) => tile.id === "total-delay")?.show(onTime)).toEqual({ value: "0 min", detail: "geen enkele vertraagde rit" });
  });
});

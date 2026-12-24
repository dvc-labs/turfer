// The tiles of the statistics screen, each module against what the artefact
// showed for the same made-up rides (tests/core/golden.json, statistics
// shown). The figures come from packages/core; a tile only rounds and words
// them.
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

function factsOf(chosen: typeof rides): TileFacts {
  return {
    t,
    locale: "nl",
    stats: rideStatistics(chosen),
    lineName: (id) => names.get(id) ?? "?",
    rideStops: (id) => {
      const ride = chosen.find((candidate) => candidate.id === id);
      return ride ? { from: names.get(ride.from_stop_id) ?? "?", to: names.get(ride.to_stop_id) ?? "?" } : null;
    },
  };
}

const facts = factsOf(rides.filter((ride) => inPass(passes.basic, ride.service_date)));
const shown = golden.statistics.shown as Record<string, string>;

describe("the tiles of the statistics", () => {
  it("are the ten of the artefact, in its order", () => {
    expect(statTiles.map((tile) => t(tile.label))).toEqual(Object.keys(shown));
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
    ]);
  });

  it.each(statTiles.map((tile) => [tile.id, tile] as const))("show what the artefact showed: %s", (_id, tile) => {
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

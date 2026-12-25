// The golden test: for the same made-up rides and passes, Turfer gives the
// same figures as the artefact. golden.json holds what the artefact's own
// code computed; numbers with decimals are compared at two decimals. Where
// Turfer differs on purpose, recorded.ts says so.
// e2e/core.spec.ts runs the same comparison in every browser.
import { describe, expect, it } from "vitest";
import { daysSeenOn, daysWithRides, lineId, passes, rides, rows, stopId } from "./fixture.ts";
import { goldenFigures } from "./golden.ts";
import golden from "./golden.json" with { type: "json" };
import { recordedFigures } from "./recorded.ts";

describe("the made-up rides", () => {
  it("are in the order Turfer reads them, the order the artefact saw them in", () => {
    const keys = rides.map((ride) => `${ride.service_date} ${ride.planned_departure ?? ""} ${ride.id}`);
    expect(keys).toEqual([...keys].sort());
  });

  it("are recorded for every pass and every day of the payback screen", () => {
    const recorded = recordedFigures();
    expect(Object.keys(recorded.payback)).toEqual(Object.keys(passes));
    expect(recorded.days).toHaveLength(daysSeenOn.length * daysWithRides.length);
  });

  it("name each line and stop once", () => {
    expect(new Set(rows.map((row) => lineId(row[2]))).size).toBe(new Set(rows.map((row) => row[2])).size);
    expect(new Set(rows.flatMap((row) => [stopId(row[3]), stopId(row[4])])).size).toBe(
      new Set(rows.flatMap((row) => [row[3], row[4]])).size,
    );
  });
});

describe("Turfer and the artefact", () => {
  const actual = goldenFigures();
  const recorded = recordedFigures();

  it("count the same rides in the pass", () => {
    expect(actual.ridesInPass).toBe(recorded.ridesInPass);
  });

  it("give the same statistics and records", () => {
    expect(actual.statistics).toEqual(recorded.statistics);
  });

  it("give the same payback screen for every number of rides", () => {
    expect(actual.payback).toEqual(recorded.payback);
  });

  // The one difference on purpose (recorded.ts): where the artefact's title
  // still asked for the minimum after the pass paid for itself.
  it("differ only where Turfer puts money before the minimum", () => {
    const artefact = golden.payback.cheap.views.filter((view) => view.rides >= 5 && view.rides <= 9);
    expect(artefact.map((view) => view.stage.kind)).toEqual(Array(5).fill("to_minimum"));
    expect(golden.milestones.cheap.slice(4, 6)).toEqual(["cheaper_than_single", "paid_back"]);
  });

  it("cheer at the same rides", () => {
    expect(actual.milestones).toEqual(recorded.milestones);
  });

  // The app cheers from the progress of a pass before and after a ride
  // (milestoneBetween), never from two counts (paybackMilestone): that way
  // too gives the cheers of the artefact, at every ride of every pass.
  it("cheer at the same rides as the app works them out", () => {
    expect(actual.milestonesInTheApp).toEqual(recorded.milestones);
    expect(Object.values(actual.milestonesInTheApp).flat().filter((cheer) => cheer !== null).length).toBeGreaterThanOrEqual(8);
  });

  it("count the same days of the pass", () => {
    expect(actual.days).toEqual(recorded.days);
  });
});

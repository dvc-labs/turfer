// What the payback screen says of a pass, against what the artefact showed
// for the same made-up passes (tests/core/golden.json, through recorded.ts,
// which names the one place Turfer differs on purpose: money first). The
// figures come from packages/core; the words only round them.
import { type PassTerms, payback } from "@turfer/core";
import { createTranslator } from "@turfer/i18n";
import { describe, expect, it } from "vitest";
import { cheerText, daysTile, paybackTiles, stageText } from "../../apps/web/src/payback-text.ts";
import golden from "../core/golden.json" with { type: "json" };
import { passes } from "../core/fixture.ts";
import { recordedFigures } from "../core/recorded.ts";

const { t } = createTranslator("nl");
const euros = (value: number) => `€\u00a0${value.toFixed(2).replace(".", ",")}`;
const viewOf = (terms: PassTerms, rides: number, today = "2026-12-20") =>
  payback(terms, Array.from({ length: rides }, () => ({ service_date: "2026-12-10" })), today);
const figures = recordedFigures();

describe("the tiles of a pass", () => {
  it.each(Object.keys(passes) as (keyof typeof passes)[])("show the money of each count of rides as the artefact did: %s", (name) => {
    for (const recorded of figures.payback[name].views) {
      const [rides, paidBack, perRide] = paybackTiles(t, "nl", viewOf(passes[name], recorded.rides), passes[name]);

      expect(rides?.value, `${name} ${String(recorded.rides)}`).toBe(String(recorded.rides));
      expect(paidBack?.value, `${name} ${String(recorded.rides)}`).toBe(euros(recorded.valueEuros));
      expect(perRide?.value, `${name} ${String(recorded.rides)}`).toBe(recorded.costPerRideEuros === null ? "–" : euros(recorded.costPerRideEuros));
      expect(perRide?.good, `${name} ${String(recorded.rides)}`).toBe(recorded.beatsRideCard);
    }
  });

  it("name the goals of the basic pass, and single tickets beside the ride card", () => {
    const [rides, paidBack, perRide] = paybackTiles(t, "nl", viewOf(passes.basic, 9), passes.basic);

    expect(rides).toMatchObject({ value: "9", of: "/ 12", detail: "minimum 8 · break-even 12" });
    expect(paidBack).toMatchObject({ value: "€\u00a021,38", detail: "van €\u00a027,50 · los: €\u00a026,10" });
    expect(paidBack?.progress).toBeCloseTo(2137.5 / 2750);
    expect(perRide?.detail).toBe("rittenkaart €\u00a02,38 · los €\u00a02,90");
  });

  // "even": single tickets are no goal of their own there.
  it("leave single tickets out where they are no goal of their own", () => {
    const [, paidBack, perRide] = paybackTiles(t, "nl", viewOf(passes.even, 3), passes.even);

    expect(paidBack?.detail).toBe("van €\u00a020,00");
    expect(perRide?.detail).toBe("rittenkaart €\u00a02,00");
  });

  // The days of the pass, and how many rides a week it still needs.
  it.each(golden.days.map((day) => [day.today, day.rides, day] as const))("count the days on %s with %i rides", (today, rides, day) => {
    const tile = daysTile(t, "nl", viewOf(passes.basic, rides, today));

    if (day.state === "upcoming") expect(tile).toMatchObject({ value: "Start", detail: `over ${String(day.daysToStart)} dagen` });
    if (day.state === "ended") expect(tile).toMatchObject({ value: "0", detail: "periode voorbij" });
    if (day.state === "running") {
      expect(tile.value).toBe(String(day.daysLeft));
      expect(tile.detail).toBe(day.ridesPerWeekShown === null ? "break-even gehaald" : `voor 12 ritten: ≈ ${day.ridesPerWeekShown} per week`);
    }
  });
});

describe("the title of a pass", () => {
  const title = (terms: PassTerms, rides: number) => stageText(t, "nl", viewOf(terms, rides));

  it("says where the pass is, money first", () => {
    expect(title(passes.basic, 0)).toEqual({ title: "Klaar om te vertrekken", sub: "Log je eerste rit op deze pas en de bus rijdt naar de eerste halte." });
    expect(title(passes.basic, 7)).toEqual({ title: "7 van de 8 ritten", sub: "Nog 1 rit tot je minimumdoel." });
    expect(title(passes.basic, 3).sub).toBe("Nog 5 ritten tot je minimumdoel.");
    expect(title(passes.basic, 8)).toEqual({
      title: "Minimumdoel gehaald",
      sub: "Nog 2 ritten tot je pas goedkoper is dan losse tickets, en 4 ritten tot de rittenkaart.",
    });
    expect(title(passes.basic, 10)).toEqual({ title: "Goedkoper dan losse tickets", sub: "Nog 2 ritten tot je pas ook de rittenkaart verslaat." });
    expect(title(passes.basic, 12)).toEqual({ title: "Terugverdiend", sub: "Vanaf nu is elke extra rit winst, zelfs tegenover de rittenkaart." });
    expect(title(passes.basic, 13)).toEqual({ title: "Terugverdiend, met bonus", sub: "1 bonusrit: je zit €\u00a03,38 boven break-even." });
    expect(title(passes.even, 6).sub).toBe("Nog 5 ritten tot je pas zich terugverdient.");
    // Money first: the cheap pass is paid back before its minimum.
    expect(title(passes.cheap, 6).title).toBe("Terugverdiend");
  });

  it("says that a pass never beats a free ride card", () => {
    expect(title({ ...passes.basic, ride_card_cents: 0 }, 8).sub).toBe("Tegen een gratis rittenkaart verdient een pas zich nooit terug.");
  });
});

describe("the cheer at a milestone", () => {
  const cheer = (terms: PassTerms, rides: number, milestone: "paid_back" | "minimum" | "cheaper_than_single") =>
    cheerText(t, "nl", { milestone, view: viewOf(terms, rides), terms });

  it("says which goal the ride reached, as the artefact did", () => {
    expect(cheer(passes.basic, 12, "paid_back")).toBe("Terugverdiend! Vanaf nu is elke rit winst.");
    expect(cheer(passes.basic, 8, "minimum")).toBe("Minimumdoel gehaald: 8 ritten!");
    expect(cheer(passes.basic, 10, "cheaper_than_single")).toBe("Goedkoper dan losse tickets van €\u00a02,90. Nog 2 ritten tot de rittenkaart.");
  });

  // A free ride card can never be beaten: no rides to go are named.
  it("names no rides to go against a free ride card", () => {
    expect(cheer({ ...passes.basic, ride_card_cents: 0 }, 10, "cheaper_than_single")).toBe("Goedkoper dan losse tickets van €\u00a02,90.");
  });
});

// @vitest-environment happy-dom
// The blocks of the route maker: the stops of a route under each other on a
// line, with what lies between two stops, and the two small fields of a
// segment. Each has the role and the name a screen reader needs.
import { mostRideMetres, mostSegmentMetres } from "@turfer/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { button } from "../../apps/web/src/components/button.ts";
import { routeStops } from "../../apps/web/src/components/route-stops.ts";
import { parseKilometres, parseMinutes, segmentFields, showKilometres } from "../../apps/web/src/components/segment-fields.ts";

beforeEach(() => document.body.replaceChildren());

const names = (block: HTMLElement) => [...block.querySelectorAll(".route-stops__name")].map((name) => name.textContent);

describe("route stops", () => {
  it("is an ordered list of the stops, each with what lies between it and the next", () => {
    const block = routeStops({
      label: "Haltes van lijn 70a",
      stops: [
        { name: "Gent Zuid", segment: ["0,6 km · 2 min"] },
        { name: "Gent Korenmarkt", segment: ["Nog in te vullen"] },
        { name: "Gent Sint-Pietersstation" },
      ],
    });

    expect(block.tagName).toBe("OL");
    expect(block.getAttribute("aria-label")).toBe("Haltes van lijn 70a");
    expect(names(block)).toEqual(["Gent Zuid", "Gent Korenmarkt", "Gent Sint-Pietersstation"]);
    const items = [...block.querySelectorAll(":scope > li")];
    expect(items.map((item) => item.querySelector(".route-stops__segment")?.textContent ?? null)).toEqual(["0,6 km · 2 min", "Nog in te vullen", null]);
    // The dots and the line between them are for the eye alone.
    expect([...block.querySelectorAll(".route-stops__dot")].every((dot) => dot.getAttribute("aria-hidden") === "true")).toBe(true);
  });

  it("gives a stop its own controls, as the last part of its row", () => {
    const up = button({ label: "Omhoog", kind: "text", size: "compact", name: "Gent Korenmarkt omhoog" });
    const block = routeStops({ label: "Haltes", stops: [{ name: "Gent Zuid" }, { name: "Gent Korenmarkt", actions: [up] }] });

    const row = block.querySelectorAll(".route-stops__row")[1];
    expect(row?.lastElementChild?.className).toBe("route-stops__actions");
    expect(row?.lastElementChild?.contains(up)).toBe(true);
    expect(block.querySelectorAll(".route-stops__row")[0]?.querySelector(".route-stops__actions")).toBeNull();
  });

  // A route of one stop has no segment yet.
  it("draws no segment after the last stop, nor for a stop without one", () => {
    const block = routeStops({ label: "Haltes", stops: [{ name: "Gent Zuid", segment: ["0,6 km"] }] });

    expect(block.querySelectorAll(".route-stops__segment")).toHaveLength(0);
    expect(routeStops({ label: "Haltes", stops: [{ name: "Gent Zuid" }, { name: "Gent Korenmarkt" }] }).querySelectorAll(".route-stops__segment")).toHaveLength(0);
  });
});

describe("the kilometres and minutes of a segment", () => {
  it("reads kilometres with a comma or a point, in metres", () => {
    expect(parseKilometres("0,6")).toBe(600);
    expect(parseKilometres(" 1.25 ")).toBe(1250);
    expect(parseKilometres("12")).toBe(12_000);
    expect(parseKilometres("0,001")).toBe(1);
    expect(parseKilometres("200")).toBe(200_000);
    expect(parseKilometres("")).toBeNull();
    // Never more than a segment can be, and never nothing at all.
    for (const wrong of ["0", "0,0004", "200,001", "1,2345", "abc", "1,2,3", "-1", "1 km"]) expect(parseKilometres(wrong), wrong).toBeUndefined();
  });

  // The ride form reads its distance the same way, up to the most a ride
  // may have: one way to read kilometres, never a second copy with other
  // rules.
  it("reads kilometres up to the most a ride may have, for the ride form", () => {
    expect(mostRideMetres).toBe(1_000_000);
    expect(mostSegmentMetres).toBe(200_000);
    expect(parseKilometres("1000", mostRideMetres)).toBe(1_000_000);
    expect(parseKilometres("250,5", mostRideMetres)).toBe(250_500);
    expect(parseKilometres("250,5")).toBeUndefined();
    for (const wrong of ["1000,001", "10000", "0", "abc"]) expect(parseKilometres(wrong, mostRideMetres), wrong).toBeUndefined();
  });

  it("reads whole minutes, where 0 is less than a minute, in seconds", () => {
    expect(parseMinutes("0")).toBe(0);
    expect(parseMinutes("3")).toBe(180);
    expect(parseMinutes(" 240 ")).toBe(14_400);
    expect(parseMinutes("")).toBeNull();
    for (const wrong of ["241", "1,5", "-1", "abc", "2 min"]) expect(parseMinutes(wrong), wrong).toBeUndefined();
  });

  it("shows metres as kilometres in the way of the language", () => {
    expect(showKilometres(600, "nl")).toBe("0,6");
    expect(showKilometres(12_345, "nl")).toBe("12,345");
    expect(showKilometres(200_000, "nl")).toBe("200");
    expect(showKilometres(1250, "en")).toBe("1.25");
  });
});

describe("segment fields", () => {
  const labels = { distance: "Afstand van Gent Zuid naar Gent Korenmarkt, in km", duration: "Rittijd van Gent Zuid naar Gent Korenmarkt, in minuten" };
  const units = { distance: "km", duration: "min" };

  it("asks the distance and the duration, each named in full, with its unit beside it", () => {
    const fields = segmentFields({ name: "segment", labels, units, distance: 600, duration: 0, locale: "nl" });
    document.body.append(fields.root);

    const inputs = [...fields.root.querySelectorAll("input")];
    expect(inputs.map((input) => document.querySelector(`label[for="${input.id}"]`)?.textContent)).toEqual([labels.distance, labels.duration]);
    expect(inputs.map((input) => input.value)).toEqual(["0,6", "0"]);
    expect(inputs.map((input) => input.getAttribute("inputmode"))).toEqual(["decimal", "numeric"]);
    // The unit is for the eye: the label says it already.
    expect([...fields.root.querySelectorAll(".segment-fields__unit")].map((unit) => [unit.textContent, unit.getAttribute("aria-hidden")])).toEqual([
      ["km", "true"],
      ["min", "true"],
    ]);
  });

  it("gives what is typed in metres and seconds: null for empty, undefined for what is no value", () => {
    const fields = segmentFields({ name: "segment", labels, units, distance: null, duration: null, locale: "nl" });

    expect(fields.values()).toEqual({ distance_m: null, duration_s: null });
    fields.distance.value = "1,5";
    fields.duration.value = "4";
    expect(fields.values()).toEqual({ distance_m: 1500, duration_s: 240 });
    fields.duration.value = "vier";
    expect(fields.values()).toEqual({ distance_m: 1500, duration_s: undefined });
  });

  // A segment from elsewhere may last 90 seconds: shown as 2 minutes, it
  // stays 90 seconds until someone changes the field (review of Codex on
  // turfer#58).
  it("keeps the seconds of a duration that is no whole minute while its field is not changed", () => {
    const fields = segmentFields({ name: "segment", labels, units, distance: 1234, duration: 90, locale: "nl" });

    expect(fields.duration.value).toBe("2");
    expect(fields.values()).toEqual({ distance_m: 1234, duration_s: 90 });
    fields.duration.value = "3";
    expect(fields.values()).toEqual({ distance_m: 1234, duration_s: 180 });
    fields.duration.value = "2";
    expect(fields.values().duration_s).toBe(90);
  });

  it("marks a field that is still empty, as long as it is", () => {
    const fields = segmentFields({ name: "segment", labels, units, distance: null, duration: 120, locale: "nl" });

    expect([fields.distance, fields.duration].map((input) => input.classList.contains("segment-fields__input--empty"))).toEqual([true, false]);
    fields.distance.value = "0,4";
    fields.distance.dispatchEvent(new Event("input"));
    expect(fields.distance.classList.contains("segment-fields__input--empty")).toBe(false);
  });

  it("tells the screen when a value is left, and says a note and what is wrong with the fields", () => {
    const onChange = vi.fn();
    const fields = segmentFields({ name: "segment", labels, units, distance: null, duration: null, locale: "nl", note: "Nog in te vullen", onChange });
    document.body.append(fields.root);

    fields.distance.value = "2";
    fields.distance.dispatchEvent(new Event("change"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(fields.root.querySelector(".segment-fields__note")?.textContent).toBe("Nog in te vullen");
    fields.setNote("Ook op lijn 70b");
    expect(fields.root.querySelector(".segment-fields__note")?.textContent).toBe("Ook op lijn 70b");

    fields.setError("Een afstand is een getal zoals 0,6.", "distance");
    const error = fields.root.querySelector(".field__error");
    expect(error?.textContent).toBe("Een afstand is een getal zoals 0,6.");
    expect(fields.distance.getAttribute("aria-describedby")?.split(" ")).toContain(error?.id);
    expect([fields.distance, fields.duration].map((input) => input.getAttribute("aria-invalid"))).toEqual(["true", null]);
    fields.setError(null);
    expect(error?.textContent).toBe("");
    expect(fields.distance.getAttribute("aria-invalid")).toBeNull();
  });
});

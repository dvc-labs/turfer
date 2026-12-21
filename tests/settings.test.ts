// The list of settings the admin may change. What protects accounts is not on
// it: sign-in, recovery, the minimum age and the first day for rides change
// only through a reviewed pull request.
import { describe, expect, it } from "vitest";
import { settingDefinitions } from "../apps/server/src/settings.ts";

describe("setting definitions", () => {
  it("have a default that passes their own rules", () => {
    for (const [key, definition] of Object.entries(settingDefinitions)) {
      expect(definition.schema.safeParse(definition.default).success, key).toBe(true);
    }
  });

  it("start with the values from the design", () => {
    expect({
      registration: settingDefinitions.registration.default,
      rides_per_day: settingDefinitions.rides_per_day.default,
      turfs_from_km_per_day: settingDefinitions.turfs_from_km_per_day.default,
      turf_window_days: settingDefinitions.turf_window_days.default,
      reward_percentage_min_turfers: settingDefinitions.reward_percentage_min_turfers.default,
      own_lines: settingDefinitions.own_lines.default,
      own_stops: settingDefinitions.own_stops.default,
      own_routes: settingDefinitions.own_routes.default,
      own_segments: settingDefinitions.own_segments.default,
      stops_per_route: settingDefinitions.stops_per_route.default,
    }).toEqual({
      registration: "closed",
      rides_per_day: 10,
      turfs_from_km_per_day: 50,
      turf_window_days: 7,
      reward_percentage_min_turfers: 20,
      own_lines: 30,
      own_stops: 300,
      own_routes: 10,
      own_segments: 300,
      stops_per_route: 60,
    });
  });

  it("are plain names, and nothing about sign-in, recovery, age or the first day", () => {
    for (const key of Object.keys(settingDefinitions)) {
      expect(key).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(key).not.toMatch(/password|login|sign_in|session|code|recovery|trusted|(^|_)age(_|$)|first_day|min_date/);
    }
  });
});

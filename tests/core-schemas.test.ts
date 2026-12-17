// The zod schemas in packages/core are the one set of rules for input: the
// browser checks a form with them, the server checks a request with them.
import { describe, expect, it } from "vitest";
import {
  ApiErrorBody,
  ClockTime,
  Day,
  errorCodes,
  locales,
  Me,
  RideWrite,
  themeChoices,
  themes,
} from "@turfer/core";
import { z } from "zod";
import { routes } from "../apps/server/src/api/openapi.ts";

describe("shared schemas", () => {
  it("are the ones the server describes its routes with", () => {
    const putRide = routes.find((route) => route.operationId === "putRide");

    expect(putRide?.body).toBe(RideWrite);
    expect(routes.find((route) => route.operationId === "getMe")?.response).toBe(Me);
  });

  it("take a day as a date and a time as on the clock, nothing else", () => {
    expect(Day.safeParse("2026-12-14").success).toBe(true);
    expect(ClockTime.safeParse("07:42").success).toBe(true);
    for (const wrong of ["14/12/2026", "2026-12-14T07:42", "2026-02-30"]) {
      expect(Day.safeParse(wrong).success, wrong).toBe(false);
    }
    for (const wrong of ["24:00", "7u42", "07:42:10", "7:42"]) {
      expect(ClockTime.safeParse(wrong).success, wrong).toBe(false);
    }
  });

  it("know the four languages and the themes as lists that can grow", () => {
    expect(locales).toEqual(["nl", "fr", "de", "en"]);
    expect(themes).toEqual(["light", "dark"]);
    expect(themeChoices).toEqual(["system", ...themes]);
    expect(Me.shape.theme.options).toEqual(themeChoices);
  });
});

describe("zod", () => {
  // Otherwise zod tries new Function to speed up parsing, which the Content
  // Security Policy forbids; Firefox reports every attempt as an error.
  it("never builds code at runtime", () => {
    expect(z.config().jitless).toBe(true);
  });
});

describe("error codes", () => {
  it("are short codes, never sentences", () => {
    for (const code of errorCodes) expect(code).toMatch(/^[a-z]+(_[a-z]+)*$/);
    expect(new Set(errorCodes).size).toBe(errorCodes.length);
  });

  it("make up the one error body, with field issues as codes too", () => {
    expect(ApiErrorBody.safeParse({ code: "not_found" }).success).toBe(true);
    expect(
      ApiErrorBody.safeParse({
        code: "validation_failed",
        fields: [{ in: "body", path: "service_date", issue: "invalid_format" }],
      }).success,
    ).toBe(true);
    expect(ApiErrorBody.safeParse({ code: "Ride not found" }).success).toBe(false);
    expect(ApiErrorBody.safeParse({ code: "not_found", message: "Ride not found" }).success).toBe(false);
  });
});

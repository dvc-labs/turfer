// The zod schemas in packages/core are the one set of rules for input: the
// browser checks a form with them, the server checks a request with them.
import { describe, expect, it } from "vitest";
import {
  agreesToTerms,
  ApiErrorBody,
  Changes,
  ClockTime,
  Day,
  errorCodes,
  firstRideDay,
  LineColorWrite,
  LineWrite,
  locales,
  Me,
  MeWrite,
  nameKey,
  nameWithoutControls,
  normalAddress,
  plainText,
  Ride,
  RideWrite,
  RouteWrite,
  rideWriteFields,
  ruleOf,
  SegmentWrite,
  SignUpAnswer,
  SignUpRequest,
  Stop,
  StopWrite,
  themeChoices,
  themes,
  Uuid,
  WalletItemWrite,
  withoutControls,
} from "@turfer/core";
import { readdirSync, readFileSync } from "node:fs";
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
    expect(themes).toEqual(["light", "dark", "oled"]);
    expect(themeChoices).toEqual(["system", ...themes]);
    expect(Me.shape.theme.options).toEqual(themeChoices);
  });
});

// A ride as a device writes it, on made-up ids.
const ride = {
  service_date: "2026-12-14",
  line_id: "0190c8a0-0000-7000-8000-000000000001",
  route_id: null,
  from_stop_id: "0190c8a0-0000-7000-8000-000000000002",
  to_stop_id: "0190c8a0-0000-7000-8000-000000000003",
  planned_departure: "07:42",
  planned_arrival: "08:05",
  departure_delay_min: 2,
  arrival_delay_min: null,
  distance_m: 6400,
  detour: false,
  vehicle_number: "2318",
  wallet_item_id: null,
  note: null,
  base_version: 0,
};

const issuesOf = (result: { success: boolean; error?: z.ZodError }) => result.error?.issues ?? [];

describe("the rules for a ride", () => {
  // A fixed line, not a setting: the database holds the same one.
  it("start on 1 December 2026: the day before is refused with a rule of its own", () => {
    expect(firstRideDay).toBe("2026-12-01");
    expect(RideWrite.safeParse({ ...ride, service_date: "2026-12-01" }).success).toBe(true);

    const before = RideWrite.safeParse({ ...ride, service_date: "2026-11-30", planned_departure: "23:59" });
    expect(before.success).toBe(false);
    expect(issuesOf(before).map((issue) => [issue.path.join("."), ruleOf(issue)])).toEqual([
      ["service_date", "ride_before_first_day"],
    ]);
  });

  it("know only real rule codes, each one also an error code of the API", () => {
    const plain = RideWrite.safeParse({ ...ride, distance_m: -1 });
    expect(issuesOf(plain).map(ruleOf)).toEqual([undefined]);
    expect(errorCodes).toEqual(
      expect.arrayContaining(["ride_before_first_day", "ride_in_future", "ride_departure_taken", "ride_day_full"]),
    );
  });

  it("take a vehicle number as short text, or none", () => {
    for (const number of ["2318", "H2318", "x".repeat(20), null]) {
      expect(RideWrite.safeParse({ ...ride, vehicle_number: number }).success, String(number)).toBe(true);
    }
    for (const number of ["", "x".repeat(21), 2318]) {
      expect(RideWrite.safeParse({ ...ride, vehicle_number: number }).success, String(number)).toBe(false);
    }
  });

  // Short on purpose: a note is a remark, not a diary, and less text is
  // less to lose.
  it("keep a note to 30 characters, and an empty note is no note", () => {
    expect(RideWrite.safeParse({ ...ride, note: "x".repeat(30) }).success).toBe(true);
    expect(RideWrite.safeParse({ ...ride, note: "x".repeat(31) }).success).toBe(false);
    expect(RideWrite.safeParse({ ...ride, note: "" }).success).toBe(false);
  });

  // A note whose key is gone stays in the database, but the server cannot
  // open it. The answer says so, so that one note never breaks a whole list;
  // a device never claims it.
  it("say whether their note could be opened, which a write never claims", () => {
    const answer = { ...ride, id: "0190c8a0-0000-7000-8000-000000000009", distance_source: "manual", version: 1, deleted: false };

    expect(Ride.safeParse({ ...answer, note_unreadable: false }).success).toBe(true);
    expect(Ride.safeParse({ ...answer, note: null, note_unreadable: true }).success).toBe(true);
    expect(Ride.safeParse(answer).success).toBe(false);
    expect(RideWrite.parse({ ...ride, note_unreadable: true })).not.toHaveProperty("note_unreadable");
  });

  it("refuse a ride that gets off where it got on", () => {
    expect(RideWrite.safeParse({ ...ride, to_stop_id: ride.from_stop_id }).success).toBe(false);
  });

  // Only the server says a distance came from the catalogue.
  it("compare every value a device writes, so that a write that differs is never taken for the same", () => {
    // sameRide decides whether a write on an old version changes nothing, and
    // whether an imported ride is one the account has: a field missing from
    // the list would be a change that goes unseen.
    const written = Object.keys(RideWrite.shape).filter((field) => field !== "base_version");

    expect([...rideWriteFields].sort()).toEqual(written.sort());
  });

    it("let a device say nothing about where the distance comes from", () => {
    const parsed = RideWrite.parse({ ...ride, distance_source: "catalogue" });

    expect(parsed).not.toHaveProperty("distance_source");
  });
});

describe("the rules for settings, line colours and the wallet", () => {
  it("take a theme from the list, with the version the change builds on", () => {
    expect(MeWrite.safeParse({ theme: "dark", base_version: 3 }).success).toBe(true);
    expect(MeWrite.safeParse({ theme: "oled", base_version: 3 }).success).toBe(true);
    expect(MeWrite.safeParse({ theme: "sepia", base_version: 3 }).success).toBe(false);
    expect(MeWrite.safeParse({ theme: "dark" }).success).toBe(false);
  });

  it("take a line colour as six capital hex digits", () => {
    expect(LineColorWrite.safeParse({ color: "#FFD800", base_version: 0 }).success).toBe(true);
    for (const color of ["#ffd800", "#FFD80", "FFD800", "yellow"]) {
      expect(LineColorWrite.safeParse({ color, base_version: 0 }).success, color).toBe(false);
    }
  });

  const pass = { name: "Winterpas", price_cents: 3100, first_day: "2026-12-06", last_day: "2027-01-05", minimum_rides: 10, base_version: 0 };

  it("take a pass of your own with a name, a price in cents, its days and a goal of 1 to 40 rides", () => {
    expect(WalletItemWrite.safeParse(pass).success).toBe(true);
    expect(WalletItemWrite.safeParse({ ...pass, last_day: pass.first_day, price_cents: 0 }).success).toBe(true);
    for (const wrong of [
      { last_day: "2026-12-05" },
      { minimum_rides: 0 },
      { minimum_rides: 41 },
      { price_cents: -1 },
      { price_cents: 31.5 },
      { name: "" },
      { name: "x".repeat(61) },
    ]) {
      expect(WalletItemWrite.safeParse({ ...pass, ...wrong }).success, JSON.stringify(wrong)).toBe(false);
    }
  });
});

// Review of phase 3: a wiped row came back whole with every full sync. The
// list of changes never lets one pass as a live row, so what it held never
// reaches a device, also when a route forgets to make its tombstone.
describe("the list of changes", () => {
  it("keeps of a wiped row only which row it is, its version and that it is wiped", () => {
    const wipedRide = { ...ride, id: "0190c8a0-0000-7000-8000-000000000004", note: "B-test", distance_source: "manual", note_unreadable: false, version: 7, deleted: true };
    const wipedStop = { id: "0190c8a0-0000-7000-8000-000000000002", name: "B-halte 1", municipality: null, version: 8, deleted: true };
    const parsed = Changes.parse({ cursor: 9, me: null, rides: [wipedRide], line_colors: [], wallet: [], lines: [], stops: [wipedStop], routes: [], segments: [], age_groups: [] });

    expect(parsed.rides).toEqual([{ id: wipedRide.id, version: 7, deleted: true }]);
    expect(parsed.stops).toEqual([{ id: wipedStop.id, version: 8, deleted: true }]);
  });
});

// Review of phase 3: a stop name with U+202E showed backwards in the list of
// rides, and an escape sequence can colour a terminal that shows an export
// or a log. A write holds no control character but a tab and a new line,
// and none of the marks that turn the direction of text. A row that is read
// stays readable, whatever it holds: only a write is refused.
describe("free text in a write", () => {
  const refused = ["x\u0007y", "x\u001b[31my", "x\u202ey", "x\u202ay", "x\u2066y", "x\u2069y", "x\u0000y", "x\ry", "x\u001fy", "x\u007fy", "x\u009b31my", "x\u0085y", "x\u0080y"];
  const stop = { name: "Teststad Markt", municipality: "Teststad", base_version: 0 };
  const writes: Record<string, (text: string) => boolean> = {
    "the note of a ride": (text) => RideWrite.safeParse({ ...ride, note: text }).success,
    "the number of a vehicle": (text) => RideWrite.safeParse({ ...ride, vehicle_number: text }).success,
    "the name of a stop": (text) => StopWrite.safeParse({ ...stop, name: `Markt ${text}` }).success,
    "the municipality of a stop": (text) => StopWrite.safeParse({ ...stop, municipality: `Teststad ${text}` }).success,
    "the number of a line": (text) => LineWrite.safeParse({ public_number: text, mode: "bus", base_version: 0 }).success,
    "the name of a pass": (text) => WalletItemWrite.safeParse({ name: `Pas ${text}`, price_cents: 3100, first_day: "2026-12-06", last_day: "2027-01-05", minimum_rides: 10, base_version: 0 }).success,
  };

  it.each(Object.keys(writes))("refuses control characters and marks that turn text in %s", (what) => {
    expect(writes[what]!("xy"), "without").toBe(true);
    for (const text of refused) expect(writes[what]!(text), JSON.stringify(text)).toBe(false);
  });

  it("keeps a tab and a new line, every letter of every script, and the marks that only lean a character", () => {
    for (const text of ["a\tb", "a\nb", "שלום", "مرحبا", "Zürich ✓", "a\u200eb", "a\u200fb", "a\u061cb", "\u00a0x"]) expect(plainText(text), JSON.stringify(text)).toBe(true);
  });

  it("still reads a row that holds them", () => {
    expect(Stop.safeParse({ id: "0190c8a0-0000-7000-8000-000000000002", name: "Markt\u202e", municipality: null, version: 1, deleted: false }).success).toBe(true);
    expect(Ride.safeParse({ ...ride, id: "0190c8a0-0000-7000-8000-000000000004", note: "x\u001by", vehicle_number: "\u202e12", distance_source: "manual", note_unreadable: false, version: 1, deleted: false }).success).toBe(true);
  });

  // Codex on #77: removed outright, a mark between two words joined them
  // ("SintJan"), and the stop had another key than the server knows it by.
  it("makes each run of them a space in a name, so that the name keeps its key", () => {
    expect(nameWithoutControls("Sint\u202eJan")).toBe("Sint Jan");
    expect(nameWithoutControls("\u2068Gent\u2069 \u0007\u202eSint-Pieters\u202c")).toBe("Gent Sint-Pieters");
    expect(nameWithoutControls("Kerk\u202eplein")).toBe("Kerk plein");
    expect(nameWithoutControls("Markt")).toBe("Markt");
    for (const name of ["Sint\u202eJan", "a\u0000b\u009bc", "Zuid\u2066\u2069station", "\u202aÉglise\u202c", "x \u202e y", "Straße\u0085Ost"]) {
      expect(nameKey(nameWithoutControls(name)), JSON.stringify(name)).toBe(nameKey(name));
    }
  });

  it("takes them out of a text for the import, and nothing else", () => {
    expect(withoutControls("Ma\u202erkt\u0007\t1\n\u2066z\u2069")).toBe("Markt\t1\nz");
    expect(withoutControls("שלום ✓")).toBe("שלום ✓");
  });
});

// Whether a module runs common.ts when it loads: it imports it bare, or takes
// at least one value from it. An import of types only is erased.
function runsCommon(source: string): boolean {
  return [...source.matchAll(/^import (type )?(?:\{([^}]*)\} from )?"([^"]+)";/gm)].some(([, typeOnly, names, path]) => {
    if (!path?.endsWith("/common.ts") || typeOnly) return false;
    return names === undefined || names.split(",").some((name) => name.trim() !== "" && !name.trim().startsWith("type "));
  });
}

describe("zod", () => {
  // Otherwise zod tries new Function to speed up parsing, which the Content
  // Security Policy forbids; Firefox reports every attempt as an error.
  it("never builds code at runtime", () => {
    expect(z.config().jitless).toBe(true);
  });

  // zod decides when a schema is made whether it may build code for it. A
  // module that makes a schema before common.ts has set jitless gets a
  // schema that tries new Function anyway: Firefox then reported it on every
  // page (the export format of step 3.8 was made first in the bundle). So
  // every module that makes a schema imports common.ts itself: a module's
  // imports run before its own code, whatever order the bundle has.
  it("is set to jitless before any module of packages/core makes a schema", () => {
    const root = new URL("../packages/core/src/", import.meta.url);
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
    const late = files.filter((file) => {
      const source = readFileSync(new URL(file, root), "utf8");
      if (!/from "zod"/.test(source) || file.endsWith("common.ts")) return false;
      return !runsCommon(source);
    });
    expect(late).toEqual([]);
  });

  // An import of types alone is gone once the code runs, and common.ts with
  // it: such a module made its schemas before jitless was set whenever it
  // was the first to load.
  it("counts only an import of common.ts that runs: a bare one, or one that takes a value", () => {
    expect(runsCommon('import "./common.ts";')).toBe(true);
    expect(runsCommon('import { Uuid } from "./common.ts";')).toBe(true);
    expect(runsCommon('import { type Locale, Uuid } from "../schemas/common.ts";')).toBe(true);
    expect(runsCommon('import {\n  type Locale,\n  Uuid,\n} from "./common.ts";')).toBe(true);
    expect(runsCommon('import type { Locale } from "./common.ts";')).toBe(false);
    expect(runsCommon('import { type Locale } from "./common.ts";')).toBe(false);
    expect(runsCommon('import { type Locale, type Theme } from "./common.ts";')).toBe(false);
    expect(runsCommon('import { Uuid } from "./uncommon.ts";')).toBe(false);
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

describe("the rules for lines, stops, routes and segments", () => {
  const [a, b] = [ride.from_stop_id, ride.to_stop_id];

  it("write an id in small letters, as Postgres does, so that one id is never two", () => {
    expect(Uuid.parse("0190C8A0-0000-7000-8000-00000000000A")).toBe("0190c8a0-0000-7000-8000-00000000000a");
  });

  it("ask a line for its number and for bus or tram", () => {
    expect(LineWrite.parse({ public_number: " 70a ", mode: "bus", base_version: 0 })).toEqual({
      public_number: "70a",
      mode: "bus",
      base_version: 0,
    });
    for (const wrong of [{ mode: "bus" }, { public_number: "70a" }, { public_number: " ", mode: "bus" }, { public_number: "70a", mode: "metro" }]) {
      expect(LineWrite.safeParse({ ...wrong, base_version: 0 }).success, JSON.stringify(wrong)).toBe(false);
    }
  });

  it("ask a stop for a name with a letter or a digit in it", () => {
    const stop = { name: "Teststad Brug", municipality: null, base_version: 0 };

    expect(StopWrite.safeParse(stop).success).toBe(true);
    for (const name of ["", "   ", "–", "x".repeat(61)]) {
      expect(StopWrite.safeParse({ ...stop, name }).success, name).toBe(false);
    }
  });

  it("take each stop once on a route, with a rule of its own", () => {
    const route = { line_id: ride.line_id, stop_ids: [a, b], base_version: 0 };

    expect(RouteWrite.safeParse(route).success).toBe(true);
    expect(RouteWrite.safeParse({ ...route, stop_ids: [] }).success).toBe(false);
    const twice = RouteWrite.safeParse({ ...route, stop_ids: [a, b, a] });
    expect(issuesOf(twice).map((issue) => [issue.path.join("."), ruleOf(issue)])).toEqual([["stop_ids", "route_stop_twice"]]);
  });

  // 0 is what a timetable gives for less than a minute; unknown is null.
  it("take 0 seconds for a segment, but no distance of 0, and never a segment that knows nothing", () => {
    const segment = { distance_m: 600, duration_s: 0, base_version: 0 };

    expect(SegmentWrite.safeParse(segment).success).toBe(true);
    expect(SegmentWrite.safeParse({ ...segment, distance_m: null }).success).toBe(true);
    for (const wrong of [{ distance_m: 0 }, { duration_s: -60 }, { distance_m: 0.5 }, { distance_m: null, duration_s: null }]) {
      expect(SegmentWrite.safeParse({ ...segment, ...wrong }).success, JSON.stringify(wrong)).toBe(false);
    }
  });
});

// Registration with e-mail and password (step 4.1): what a page sends. The
// server checks it with this schema before the library gets anything, and
// builds the library's body itself from what passed.
describe("a registration", () => {
  const registration = {
    email: "new.turfer@example.test",
    password: "correct horse battery staple",
    locale: "fr",
    accepted_terms: true,
    at_least_13: true,
  };
  // A valid address of a given length: 64 characters before the @, labels
  // of at most 63 after it.
  const longAddress = (length: number) => `${"a".repeat(64)}@${"b".repeat(61)}.${"c".repeat(61)}.${"d".repeat(length - 64 - 1 - 61 - 1 - 61 - 1 - 5)}.test`;
  const ruleOfPassword = (password: string) => issuesOf(SignUpRequest.safeParse({ ...registration, password })).map(ruleOf);

  it("takes an address, a password, a language and two plain yeses", () => {
    expect(SignUpRequest.parse(registration)).toEqual(registration);
  });

  it("leaves out whatever else a page sends, such as a name, a picture or an address to go back to", () => {
    const parsed = SignUpRequest.parse({ ...registration, name: "<b>x</b>", image: "https://elsewhere.example/x.png", callbackURL: "//elsewhere.example" });

    expect(Object.keys(parsed).sort()).toEqual(["accepted_terms", "at_least_13", "email", "locale", "password"]);
  });

  // Without both yeses nothing is kept and no mail leaves: the page cannot
  // send an agreement on someone's behalf other than a plain true.
  it.each([
    ["no agreement", { accepted_terms: undefined }],
    ["a false agreement", { accepted_terms: false }],
    ["an agreement as text", { accepted_terms: "true" }],
    ["no declaration of age", { at_least_13: undefined }],
    ["a false declaration of age", { at_least_13: false }],
  ])("refuses %s", (_case, changed) => {
    expect(SignUpRequest.safeParse({ ...registration, ...changed }).success).toBe(false);
  });

  it("takes only the four languages", () => {
    for (const locale of locales) expect(SignUpRequest.safeParse({ ...registration, locale }).success, locale).toBe(true);
    for (const locale of ["es", "NL", "nl-BE", "../nl", ""]) expect(SignUpRequest.safeParse({ ...registration, locale }).success, locale).toBe(false);
  });

  // An address at most 254 characters, without NUL or a line break.
  it.each([
    ["an address of 255 characters", longAddress(255)],
    ["an address with NUL", "new\u0000turfer@example.test"],
    ["an address with a line break", "new.turfer@example.test\nBcc: other@example.test"],
    ["no address", "not an address"],
  ])("refuses %s", (_case, email) => {
    expect(SignUpRequest.safeParse({ ...registration, email }).success).toBe(false);
  });

  it("takes an address of 254 characters", () => {
    expect(longAddress(254)).toHaveLength(254);
    expect(SignUpRequest.safeParse({ ...registration, email: longAddress(254) }).success).toBe(true);
  });

  // 8 to 128 characters, each character counted once (NIST SP 800-63B-4),
  // in one spelling (NFC). No other rule: no digit or sign asked, never
  // trimmed. Each limit has a code of its own, so the form can say which.
  it("takes a password of 8 to 128 characters, spaces and all", () => {
    for (const password of ["12345678", " ".repeat(8), "x".repeat(128), "😀".repeat(128), "cafe\u0301 au lait"]) {
      expect(SignUpRequest.safeParse({ ...registration, password }).success, password).toBe(true);
    }
  });

  it("refuses a password of 7 characters with password_too_short, and of 129 with password_too_long", () => {
    expect(ruleOfPassword("1234567")).toEqual(["password_too_short"]);
    expect(ruleOfPassword("😀".repeat(7))).toEqual(["password_too_short"]);
    expect(ruleOfPassword("x".repeat(129))).toEqual(["password_too_long"]);
    expect(ruleOfPassword("😀".repeat(129))).toEqual(["password_too_long"]);
  });

  it("knows both codes as error codes of the API, and those of a breach", () => {
    expect(errorCodes).toEqual(
      expect.arrayContaining(["password_too_short", "password_too_long", "password_breached", "password_check_unavailable"]),
    );
  });

  it("keeps an address in small letters, as the library does", () => {
    expect(normalAddress("New.Turfer@Example.TEST")).toBe("new.turfer@example.test");
  });

  it("answers the same, whatever became of it", () => {
    expect(SignUpAnswer.parse({ next: "confirm_address" })).toEqual({ next: "confirm_address" });
    expect(SignUpAnswer.safeParse({ next: "confirm_address", user: {} }).success).toBe(false);
  });
});

// The first sign-in with Google makes an account only with the same two
// yeses, sent with the start of the sign-in (step 4.1).
describe("the agreement at a first sign-in with Google", () => {
  it("counts only two plain yeses", () => {
    expect(agreesToTerms({ return_to: "/app", accepted_terms: true, at_least_13: true })).toBe(true);
    for (const sent of [{ accepted_terms: true }, { at_least_13: true }, { accepted_terms: "true", at_least_13: true }, {}, null]) {
      expect(agreesToTerms(sent), JSON.stringify(sent)).toBe(false);
    }
  });
});

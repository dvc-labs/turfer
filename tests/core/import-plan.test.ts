// The import: what an export file adds to an account. It only adds; the one
// exception is a ride at a departure the account already has, where the
// Turfer chooses which ride to keep. Importing twice adds nothing the second
// time, and an export imported into the same account changes nothing. The
// server writes the plan in one transaction (step 3.8, pull request 2).
// Invented data only.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  type AccountRows,
  type ExportFile,
  type ImportChoice,
  type ImportRules,
  LineColorWrite,
  LineWrite,
  type Ride,
  RideWrite,
  RouteWrite,
  SegmentWrite,
  StopWrite,
  exportOf,
  importedText,
  planImport,
  readExport,
} from "@turfer/core";
import {
  accountId,
  applied,
  colourRow,
  emptyAccount,
  fileId,
  frozenFile,
  idMaker,
  lineRow,
  rideRow,
  routeRow,
  rules,
  segmentRow,
  stopRow,
  walletRow,
  writesOf,
} from "./import-account.ts";

const plan = (file: ExportFile, account: AccountRows, options: { rules?: Partial<ImportRules>; keepFile?: ImportChoice[] } = {}) =>
  planImport({ file, account, rules: { ...rules, ...options.rules }, keepFile: options.keepFile ?? [], newId: idMaker() });

const planned = (...args: Parameters<typeof plan>) => {
  const planning = plan(...args);
  if (!planning.ok) throw new Error(`the plan is refused: ${planning.code}`);
  return planning.plan;
};

// The frozen file with its rides replaced, to try one rule at a time.
const withRides = (rides: Partial<ExportFile["rides"][number]>[]): ExportFile => {
  const file = frozenFile();
  const base = file.rides[1]!;
  return {
    ...file,
    rides: rides.map((values, n) => ({ ...base, route_id: null, wallet_item_id: null, note: null, id: fileId(500 + n), ...values })),
  };
};

// Review of phase 3: the API refuses control characters and marks that turn
// text in a write. A file of an older Turfer may hold them: it stays
// readable, and what comes in holds them no more.
describe("a file whose text holds control characters", () => {
  const turned = (): ExportFile => {
    const file = frozenFile();
    return {
      ...file,
      lines: file.lines.map((line, n) => (n === 0 ? { ...line, public_number: `\u202e${line.public_number}\u0007` } : line)),
      stops: file.stops.map((stop, n) => (n === 0 ? { ...stop, name: `${stop.name}\u202e`, municipality: "\u2066\u2069" } : stop)),
      rides: file.rides.map((ride) => ({ ...ride, note: "B\u001b[31mtest", vehicle_number: "40\u202e21" })),
    };
  };

  it("comes in without them, so that every write passes the API", () => {
    const result = planned(importedText(turned())!, emptyAccount());
    const plain = planned(frozenFile(), emptyAccount());

    expect(result.lines.map(({ write }) => write)).toEqual(plain.lines.map(({ write }) => write));
    expect(result.stops.map(({ write }) => write)).toEqual(plain.stops.map(({ write }) => write));
    // A ride whose note the file could not open comes in without one.
    expect(result.rides.filter(({ write }) => write.note === "B[31mtest").length).toBeGreaterThan(0);
    for (const { write } of result.rides) {
      expect([null, "B[31mtest"]).toContain(write.note);
      expect(write.vehicle_number).toBe("4021");
    }
    for (const { write } of result.lines) expect(LineWrite.safeParse(write).success).toBe(true);
    for (const { write } of result.stops) expect(StopWrite.safeParse(write).success).toBe(true);
    for (const { write } of result.rides) expect(RideWrite.safeParse(write).success, JSON.stringify(write)).toBe(true);
  });

  // Codex on #77: "Kerk\u202eplein" and "Kerkplein" are two stops to the
  // format ("kerk plein" and "kerkplein"). Removed outright, the mark made
  // them one name, the preview added both, and the import failed on the
  // second (stop_name_taken). Each run of marks is a space in a name, so
  // both keep their key.
  it("keeps two stops apart that only a mark between two words tells apart", () => {
    const file = frozenFile();
    const twins: ExportFile = {
      ...file,
      stops: [...file.stops, { id: fileId(81), name: "Kerk\u202eplein", municipality: "Voorbeeldgem" }, { id: fileId(82), name: "Kerkplein", municipality: "Voorbeeldgem" }],
    };
    expect(readExport(JSON.parse(JSON.stringify(twins))).ok).toBe(true);

    const text = importedText(twins)!;
    const result = planned(text, emptyAccount());

    expect(text.stops.slice(-2).map((stop) => stop.name)).toEqual(["Kerk plein", "Kerkplein"]);
    expect(result.counts.stops).toMatchObject({ added: file.stops.length + 2, unclear: 0 });
    expect(() => applied(emptyAccount(), result)).not.toThrow();
    // Back into the account it came from, both are found by their id.
    const own = { ...emptyAccount(), stops: [stopRow(81, "Kerk\u202eplein", "Voorbeeldgem", { id: fileId(81) }), stopRow(82, "Kerkplein", "Voorbeeldgem", { id: fileId(82) })] };
    expect(planned(text, own).counts.stops).toMatchObject({ present: 2 });
  });

  // Review of #77: a row kept before the API refused these characters may
  // still hold them. The plan compares the account's rows cleaned the same
  // way as the file, so that row is found, never made a second time.
  it("finds rows of the account that hold such characters from before", () => {
    const account = applied(emptyAccount(), planned(frozenFile(), emptyAccount()));
    const before = planned(frozenFile(), account);
    const marked: AccountRows = {
      ...account,
      lines: account.lines.map((line) => ({ ...line, public_number: `${line.public_number}\u0085` })),
      stops: account.stops.map((stop) => ({ ...stop, name: stop.name.replace(" ", "\u202e") })),
      rides: account.rides.map((ride) => ({ ...ride, vehicle_number: ride.vehicle_number === null ? null : `\u0007${ride.vehicle_number}` })),
    };

    const result = planned(frozenFile(), marked);

    expect(result.counts).toEqual(before.counts);
    expect(result.lines).toEqual([]);
    expect(result.stops).toEqual([]);
  });

  // Two stops of a file with one key, which the account has neither of, are
  // a name that fits more than one stop: unclear, with what needs them,
  // never both made (the second would be refused, and the import with it).
  it("makes two stops of a file with one key unclear, and never both", () => {
    const file = frozenFile();
    const twins: ExportFile = {
      ...file,
      stops: [...file.stops, { id: fileId(81), name: "Hoek", municipality: null }, { id: fileId(82), name: "HOEK", municipality: null }],
      rides: [...file.rides, { ...file.rides[1]!, id: fileId(583), from_stop_id: fileId(81), to_stop_id: fileId(82), planned_departure: "06:01", route_id: null, wallet_item_id: null }],
    };

    const result = planned(twins, emptyAccount());

    expect(result.counts.stops).toMatchObject({ added: file.stops.length, unclear: 2 });
    expect(result.stops.map(({ write }) => write.name)).not.toContain("Hoek");
    expect(result.counts.rides.unclear).toBeGreaterThan(0);
    expect(() => applied(emptyAccount(), result)).not.toThrow();
  });

  it("leaves a note or a number with nothing else empty, and a file whose line has nothing else damaged", () => {
    const file = frozenFile();
    const empty = importedText({ ...file, rides: file.rides.map((ride) => ({ ...ride, note: "\u202e", vehicle_number: "\u0007" })) });
    expect(empty?.rides.map((ride) => [ride.note, ride.vehicle_number])).toEqual(file.rides.map(() => [null, null]));
    expect(importedText({ ...file, lines: file.lines.map((line, n) => (n === 0 ? { ...line, public_number: " \u0007 " } : line)) })).toBeNull();
  });
});

describe("an import into an empty account", () => {
  const result = planned(frozenFile(), emptyAccount());

  it("adds every line, stop, colour, route and segment of the file", () => {
    expect(result.lines.map(({ write }) => [write.public_number, write.mode, write.base_version])).toEqual([
      ["3", "bus", 0],
      ["70a", "tram", 0],
    ]);
    expect(result.stops.map(({ write }) => write.name)).toEqual(["Teststad Station", "Teststad Markt", "Kerk"]);
    expect(result.line_colors.map(({ write }) => write)).toEqual([{ color: "#E40521", base_version: 0 }]);
    expect(result.routes).toHaveLength(1);
    expect(result.segments).toHaveLength(2);
    expect(result.counts.lines).toEqual({ added: 2, present: 0, unclear: 0 });
    expect(result.counts.stops).toEqual({ added: 3, present: 0, unclear: 0 });
    expect(result.counts.line_colors).toEqual({ added: 1, present: 0 });
    expect(result.counts.routes).toEqual({ added: 1, present: 0, unclear: 0 });
    expect(result.counts.segments).toEqual({ added: 2, present: 0, unclear: 0 });
  });

  it("gives every row a new id of its own, never the id in the file", () => {
    const ids = [...result.lines, ...result.stops, ...result.routes, ...result.rides].map(({ id }) => id);

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.some((id) => id.startsWith("0190c8a0-0000-7000-8000-"))).toBe(false);
  });

  it("points every row at the new ids", () => {
    const [three] = result.lines;
    const [station, market, church] = result.stops;
    const ride = result.rides.find(({ write }) => write.planned_departure === "07:42")!;

    expect(result.routes[0]!.write).toEqual({ line_id: three!.id, stop_ids: [station!.id, market!.id, church!.id], base_version: 0 });
    expect(result.line_colors[0]!.line_id).toBe(three!.id);
    expect(ride.write).toMatchObject({ line_id: three!.id, route_id: result.routes[0]!.id, from_stop_id: station!.id, to_stop_id: church!.id });
  });

  it("leaves out a ride before 1 December 2026, and counts it", () => {
    expect(result.rides.map(({ write }) => write.service_date)).toEqual(["2026-12-02", "2026-12-02", "2026-12-03"]);
    expect(result.counts.rides).toMatchObject({ added: 3, before_first_day: 1 });
  });

  it("keeps what each ride holds, but a note the old server could not open and a product of the wallet", () => {
    const ride = result.rides.find(({ write }) => write.planned_departure === "07:42")!.write;

    expect(ride).toMatchObject({ departure_delay_min: 1, arrival_delay_min: 2, distance_m: 2100, vehicle_number: "4321", note: "Vol", detour: false });
    expect(ride.wallet_item_id).toBeNull();
    expect(result.rides.find(({ write }) => write.planned_departure === "17:05")!.write.note).toBeNull();
    expect(result.rides.find(({ write }) => write.planned_departure === null)!.write.detour).toBe(true);
  });

  it("reads no wallet until step 5.9, and counts the rides that lose their product", () => {
    expect(result.counts.wallet_not_read).toBe(1);
    expect(result.counts.rides_without_product).toBe(1);
  });

  it("is a plan the server takes, in its order: what a row points at is there before it", () => {
    // applied() refuses what the server refuses, such as a ride on a line
    // that is not there yet.
    const account = applied(emptyAccount(), result);

    expect(account.rides).toHaveLength(3);
    expect(account.lines).toHaveLength(2);
    expect(() => applied(emptyAccount(), { ...result, lines: [], line_colors: [] })).toThrow("reference_not_found");
  });
});

describe("importing twice", () => {
  it("adds nothing the second time", () => {
    const once = applied(emptyAccount(), planned(frozenFile(), emptyAccount()));
    const again = planned(frozenFile(), once);

    expect(writesOf(again)).toBe(0);
    expect(again.counts.lines).toEqual({ added: 0, present: 2, unclear: 0 });
    expect(again.counts.stops).toEqual({ added: 0, present: 3, unclear: 0 });
    expect(again.counts.line_colors).toEqual({ added: 0, present: 1 });
    expect(again.counts.routes).toEqual({ added: 0, present: 1, unclear: 0 });
    expect(again.counts.segments).toEqual({ added: 0, present: 2, unclear: 0 });
    expect(again.counts.rides).toMatchObject({ added: 0, present: 3, before_first_day: 1 });
  });

  it("adds nothing the second time for a file with two routes of one line along the same stops", () => {
    // The second time both routes fit two routes of the account: unclear. A
    // ride on one of them is still the same ride.
    const file = frozenFile();
    file.routes.push({ ...file.routes[0]!, id: fileId(22) });
    file.rides[2] = { ...file.rides[2]!, line_id: fileId(1), route_id: fileId(22), from_stop_id: fileId(11), to_stop_id: fileId(13) };
    const once = applied(emptyAccount(), planned(file, emptyAccount()));
    const again = planned(file, once);

    expect(once.routes).toHaveLength(2);
    expect(again.counts.routes).toEqual({ added: 0, present: 0, unclear: 2 });
    expect(writesOf(again)).toBe(0);
    expect(again.conflicts).toEqual([]);
  });

  it("adds no ride the second time when the account wiped its route in between", () => {
    const once = applied(emptyAccount(), planned(frozenFile(), emptyAccount()));
    const wiped = { ...once, routes: once.routes.map((route) => ({ ...route, deleted: true, version: route.version + 100 })) };
    const again = planned(frozenFile(), wiped);

    // The route comes back as a route; the ride on it stays the one ride.
    expect(again.routes).toHaveLength(1);
    expect(again.rides).toEqual([]);
    expect(again.conflicts).toEqual([]);
  });

  it("adds nothing the second time, also when the rows were renamed in between by their id", () => {
    const once = applied(emptyAccount(), planned(frozenFile(), emptyAccount()));
    const file = exportOf(once);

    expect(writesOf(planned(file, once))).toBe(0);
  });
});

describe("an export imported into the same account", () => {
  const three = lineRow(1, "3");
  const [station, market] = [stopRow(11, "Teststad Station"), stopRow(12, "Teststad Markt")];
  const account: AccountRows = {
    ...emptyAccount(),
    lines: [three],
    stops: [station, market],
    routes: [routeRow(21, three.id, [station.id, market.id])],
    segments: [segmentRow(station.id, market.id, 1200, 180)],
    line_colors: [colourRow(three.id, "#E40521")],
    wallet: [walletRow(31)],
    rides: [
      rideRow(41, { line_id: three.id, from_stop_id: station.id, to_stop_id: market.id, route_id: accountId(21), wallet_item_id: accountId(31) }),
      rideRow(42, { line_id: three.id, from_stop_id: market.id, to_stop_id: station.id, planned_departure: null, note: "Laat" }),
      rideRow(43, { line_id: three.id, from_stop_id: market.id, to_stop_id: station.id, planned_departure: null, note: "Laat" }),
    ],
  };

  it("changes nothing", () => {
    const result = planned(exportOf(account), account);

    expect(writesOf(result)).toBe(0);
    expect(result.conflicts).toEqual([]);
    expect(result.counts.rides).toMatchObject({ added: 0, present: 3 });
    expect(result.counts.rides_without_product).toBe(0);
  });

  it("changes nothing, also when its rows were changed since the export", () => {
    const file = exportOf(account);
    const changed: AccountRows = {
      ...account,
      lines: [{ ...three, public_number: "3N", version: 2 }],
      stops: [{ ...station, name: "Teststad Centraal", version: 2 }, market],
      rides: account.rides.map((ride) => ({ ...ride, note: "Anders", version: 2 })),
    };

    expect(writesOf(planned(file, changed))).toBe(0);
  });

  it("brings back a ride without a departure that was wiped since, beside the same ride that stayed", () => {
    // Rides 42 and 43 are the same ride, twice: ride 42 of the file is found
    // by its id, so ride 43 of the file is not found in it again.
    const file = exportOf(account);
    const wiped: AccountRows = { ...account, rides: account.rides.map((ride) => (ride.id === accountId(43) ? { ...ride, deleted: true, version: 2 } : ride)) };
    const result = planned(file, wiped);

    expect(result.rides).toHaveLength(1);
    expect(result.rides[0]!.write).toMatchObject({ planned_departure: null, note: "Laat", base_version: 0 });
    expect(result.rides[0]!.id).not.toBe(accountId(43));
    expect(result.counts.rides).toMatchObject({ added: 1, present: 2 });
  });

  it("brings back a ride that was wiped since, as a new ride", () => {
    const file = exportOf(account);
    const wiped: AccountRows = { ...account, rides: account.rides.map((ride, n) => (n === 0 ? { ...ride, deleted: true, version: 2 } : ride)) };
    const result = planned(file, wiped);

    expect(result.rides).toHaveLength(1);
    expect(result.rides[0]!.id).not.toBe(accountId(41));
    expect(result.rides[0]!.write.base_version).toBe(0);
  });
});

describe("a file of another account, with the same lines, stops and rides under other ids", () => {
  it("finds them by number, kind and name, and adds nothing", () => {
    const once = applied(emptyAccount(), planned(frozenFile(), emptyAccount()));
    const result = planned(frozenFile(), { ...once });
    const renumbered = exportOf(once);

    expect(writesOf(result)).toBe(0);
    expect(renumbered.lines[0]!.id).not.toBe(fileId(1));
  });

  it("finds a line whatever capitals and spaces its number has, but never a tram for a bus", () => {
    const account: AccountRows = { ...emptyAccount(), lines: [lineRow(1, " 70A ", "tram"), lineRow(2, "3", "tram")] };
    const result = planned(frozenFile(), account);

    expect(result.counts.lines).toEqual({ added: 1, present: 1, unclear: 0 });
    expect(result.lines.map(({ write }) => [write.public_number, write.mode])).toEqual([["3", "bus"]]);
  });

  it("finds a stop as the API does, and keeps two municipalities apart", () => {
    const account: AccountRows = { ...emptyAccount(), stops: [stopRow(11, "teststad  STATION"), stopRow(13, "Kerk", "Teststad")] };
    const result = planned(frozenFile(), account);

    expect(result.counts.stops).toEqual({ added: 2, present: 1, unclear: 0 });
    expect(result.stops.map(({ write }) => [write.name, write.municipality])).toEqual([
      ["Teststad Markt", null],
      ["Kerk", "Voorbeeldgem"],
    ]);
  });
});

// The export leaves a wiped route or pass out of a ride (keptIf in
// export.ts), while the ride of the account still carries it. A file that
// comes back by way of another account finds no ride by its id: the ride of
// the account is then the same ride as the file's ride without a route or a
// product. Compared with the wiped row it carries, a ride without a
// departure came in twice, and a ride with one asked which to keep.
describe("a ride whose route or pass the account wiped since", () => {
  const three = lineRow(1, "3");
  const [station, market] = [stopRow(11, "Teststad Station"), stopRow(12, "Teststad Markt")];
  const base = { line_id: three.id, from_stop_id: station.id, to_stop_id: market.id };
  const accountWith = (rides: Ride[], wiped: { route: boolean; pass: boolean }): AccountRows => ({
    ...emptyAccount(),
    lines: [three],
    stops: [station, market],
    routes: [routeRow(21, three.id, [station.id, market.id], { deleted: wiped.route, version: 9 })],
    wallet: [walletRow(31, { deleted: wiped.pass, version: 9 })],
    rides,
  });
  // The same file under the ids of another account.
  const elsewhere = (file: ExportFile): ExportFile => JSON.parse(JSON.stringify(file).replaceAll("-7000-a000-", "-7000-b000-")) as ExportFile;

  it.each([
    ["a wiped route, with a departure", { route_id: accountId(21) }, { route: true, pass: false }],
    ["a wiped route, without a departure", { route_id: accountId(21), planned_departure: null }, { route: true, pass: false }],
    ["a wiped pass, with a departure", { wallet_item_id: accountId(31) }, { route: false, pass: true }],
    ["a wiped pass, without a departure", { wallet_item_id: accountId(31), planned_departure: null }, { route: false, pass: true }],
    ["both wiped, without a departure", { route_id: accountId(21), wallet_item_id: accountId(31), planned_departure: null }, { route: true, pass: true }],
  ] as const)("is the same ride as the file's ride that lost it: %s", (_name, values, wiped) => {
    const account = accountWith([rideRow(41, { ...base, ...values })], wiped);
    const file = elsewhere(exportOf(account));
    expect(file.rides[0]).toMatchObject({ route_id: null, wallet_item_id: null });
    const result = planned(file, account);

    expect(result.rides).toEqual([]);
    expect(result.conflicts).toEqual([]);
    expect(result.counts.rides).toMatchObject({ added: 0, present: 1, kept: 0 });
  });

  // An export of before the wipe names the route. It comes back as a new
  // route of the same line and stops, and the ride on it is still the ride.
  it("is the same ride as the file's ride that still names the route", () => {
    const before = accountWith([rideRow(41, { ...base, route_id: accountId(21) })], { route: false, pass: false });
    const file = elsewhere(exportOf(before));
    const result = planned(file, accountWith(before.rides, { route: true, pass: false }));

    expect(result.rides).toEqual([]);
    expect(result.conflicts).toEqual([]);
    expect(result.counts.rides).toMatchObject({ added: 0, present: 1 });
  });

  // A route or a pass that is still there is a value of the ride like any
  // other: a file's ride without it is another ride.
  it("is another ride than the file's ride without it while the route or the pass is there", () => {
    for (const values of [{ route_id: accountId(21) }, { wallet_item_id: accountId(31) }]) {
      const account = accountWith([rideRow(41, { ...base, ...values })], { route: false, pass: false });
      const file = elsewhere(exportOf(account));
      file.rides[0] = { ...file.rides[0]!, route_id: null, wallet_item_id: null };

      expect(planned(file, account).conflicts, JSON.stringify(values)).toHaveLength(1);
    }
  });

  // A wiped route says only that the ride may have none. Another route in
  // the file is another ride.
  it("is another ride than the file's ride on another route", () => {
    const church = stopRow(13, "Kerk");
    const account: AccountRows = {
      ...accountWith([rideRow(41, { ...base, route_id: accountId(21) })], { route: true, pass: false }),
      stops: [station, market, church],
    };
    const file = elsewhere(exportOf(account));
    file.routes.push({ id: fileId(90), line_id: file.lines[0]!.id, stop_ids: [file.stops.find((stop) => stop.name === "Teststad Station")!.id, file.stops.find((stop) => stop.name === "Kerk")!.id, file.stops.find((stop) => stop.name === "Teststad Markt")!.id] });
    file.rides[0] = { ...file.rides[0]!, route_id: fileId(90) };

    expect(planned(file, account).conflicts).toHaveLength(1);
  });
});

describe("a name that fits more than one row", () => {
  it("is never guessed: the rides on it are left out and counted", () => {
    const account: AccountRows = { ...emptyAccount(), lines: [lineRow(1, "3"), lineRow(2, "3")] };
    const result = planned(frozenFile(), account);

    expect(result.counts.lines).toEqual({ added: 1, present: 0, unclear: 1 });
    expect(result.lines.map(({ write }) => write.public_number)).toEqual(["70a"]);
    expect(result.rides.map(({ write }) => write.planned_departure)).toEqual([null, "17:05"]);
    expect(result.counts.rides.unclear).toBe(1);
    expect(result.counts.routes).toEqual({ added: 0, present: 0, unclear: 1 });
    expect(result.line_colors).toEqual([]);
  });

  it("is never guessed when the file has two lines of one number and kind and the account one", () => {
    const file = frozenFile();
    file.lines.push({ id: fileId(3), public_number: "3", mode: "bus", color: null });
    const result = planned(file, { ...emptyAccount(), lines: [lineRow(1, "3")] });

    expect(result.counts.lines).toEqual({ added: 1, present: 0, unclear: 2 });
  });

  it("makes both lines of one number and kind for an account that has none", () => {
    const file = frozenFile();
    file.lines.push({ id: fileId(3), public_number: "3", mode: "bus", color: null });
    const result = planned(file, emptyAccount());

    expect(result.counts.lines).toEqual({ added: 3, present: 0, unclear: 0 });
  });

  it("is never guessed for a stop whose name the account gave to the stop the file finds by its id", () => {
    // The account renamed the station to the name of the market: the file's
    // market then fits a stop that is the file's station already.
    const account: AccountRows = { ...emptyAccount(), stops: [stopRow(1, "Teststad Markt", null, { id: fileId(11) })] };
    const result = planned(frozenFile(), account);

    expect(result.counts.stops).toEqual({ added: 1, present: 1, unclear: 1 });
    expect(result.counts.segments).toEqual({ added: 0, present: 0, unclear: 2 });
    expect(result.stops.map(({ write }) => write.name)).toEqual(["Kerk"]);
    // The ride that leaves from the market is left out; the others come in.
    expect(result.rides.map(({ write }) => write.planned_departure)).toEqual(["07:42", null]);
    expect(result.counts.rides.unclear).toBe(1);
  });

  it("is never guessed for two routes of one line along the same stops", () => {
    const once = applied(emptyAccount(), planned(frozenFile(), emptyAccount()));
    const twin = { ...once.routes[0]!, id: accountId(99) };
    const result = planned(frozenFile(), { ...once, routes: [...once.routes, twin] });

    expect(result.counts.routes).toEqual({ added: 0, present: 0, unclear: 1 });
    expect(writesOf(result)).toBe(0);
    // The ride on it is the same ride: no question which one to keep.
    expect(result.conflicts).toEqual([]);
  });

  it("leaves out the route of a new ride when the route is unclear, and counts it", () => {
    const once = applied(emptyAccount(), planned({ ...frozenFile(), rides: [] }, emptyAccount()));
    const twin = { ...once.routes[0]!, id: accountId(99) };
    const result = planned(frozenFile(), { ...once, routes: [...once.routes, twin] });
    const ride = result.rides.find(({ write }) => write.planned_departure === "07:42")!.write;

    expect(ride.route_id).toBeNull();
    expect(result.counts.rides_without_route).toBe(1);
  });
});

describe("what the account wiped", () => {
  it("is not found again: a line, stop or route of the file comes back as a new one", () => {
    const once = applied(emptyAccount(), planned(frozenFile(), emptyAccount()));
    const wipe = <R extends { deleted: boolean; version: number }>(rows: R[]) => rows.map((row) => ({ ...row, deleted: true, version: row.version + 100 }));
    const wiped = { ...once, lines: wipe(once.lines), stops: wipe(once.stops), routes: wipe(once.routes), rides: [] };
    const result = planned(frozenFile(), wiped);

    expect(result.counts.lines).toEqual({ added: 2, present: 0, unclear: 0 });
    expect(result.counts.stops).toEqual({ added: 3, present: 0, unclear: 0 });
    expect(result.counts.routes).toEqual({ added: 1, present: 0, unclear: 0 });
    const newIds = new Set([...result.lines, ...result.stops, ...result.routes].map(({ id }) => id));
    for (const { write } of result.rides) {
      expect(newIds.has(write.line_id) && newIds.has(write.from_stop_id) && newIds.has(write.to_stop_id)).toBe(true);
    }
    expect(applied(wiped, result).rides).toHaveLength(3);
  });
});

describe("what the account has already", () => {
  const once = () => applied(emptyAccount(), planned(frozenFile(), emptyAccount()));

  it("keeps its own colour of a line, and brings back a colour that was wiped on its version", () => {
    const account = once();
    const other = { ...account, line_colors: [{ ...account.line_colors[0]!, color: "#0056A4" }] };
    const wiped = { ...account, line_colors: [{ ...account.line_colors[0]!, deleted: true, version: 77 }] };

    expect(planned(frozenFile(), other).line_colors).toEqual([]);
    expect(planned(frozenFile(), other).counts.line_colors).toEqual({ added: 0, present: 1 });
    expect(planned(frozenFile(), wiped).line_colors.map(({ write }) => write)).toEqual([{ color: "#E40521", base_version: 77 }]);
  });

  it("keeps its own segment, and writes a segment that was wiped on the version of its tombstone", () => {
    const account = once();
    const [first, second] = account.segments;
    const changed = { ...account, segments: [{ ...first!, distance_m: 999 }, { ...second!, deleted: true, version: 88 }] };
    const result = planned(frozenFile(), changed);

    expect(result.segments.map(({ write }) => write)).toEqual([{ distance_m: null, duration_s: 240, base_version: 88 }]);
    expect(result.counts.segments).toEqual({ added: 1, present: 1, unclear: 0 });
  });

  it("keeps a product of the wallet that the account has by its id", () => {
    const result = planned(frozenFile(), { ...emptyAccount(), wallet: [walletRow(31, { id: fileId(31) })] });

    expect(result.rides.find(({ write }) => write.planned_departure === "07:42")!.write.wallet_item_id).toBe(fileId(31));
    expect(result.counts.rides_without_product).toBe(0);
    expect(result.counts.wallet_not_read).toBe(1);
  });
});

// A file made where the key could not open a ride's note says nothing of
// it, also when a hand-edited file puts a note next to that flag.
describe("a new ride whose note the file could not open", () => {
  it("comes in without a note", () => {
    const file = frozenFile();
    const flagged = { ...file, rides: file.rides.map((ride) => (ride.id === fileId(42) ? { ...ride, note: "Toch iets", note_unreadable: true } : ride)) };
    const result = planned(flagged, emptyAccount());

    expect(result.rides.find((ride) => ride.write.planned_departure === "07:42")!.write.note).toBeNull();
  });
});

describe("a ride at a departure that the account has already", () => {
  const once = applied(emptyAccount(), planned(frozenFile(), emptyAccount()));
  const mine = once.rides.find((ride) => ride.planned_departure === "07:42")!;
  const other = { ...once, rides: once.rides.map((ride) => (ride.id === mine.id ? { ...ride, note: "Mijn rit", version: 50 } : ride)) };

  it("is present when it is the same ride", () => {
    expect(planned(frozenFile(), once).conflicts).toEqual([]);
  });

  it("is another ride when any value that a device writes differs", () => {
    const changes: Partial<Ride>[] = [
      { from_stop_id: once.stops[1]!.id, to_stop_id: once.stops[2]!.id },
      { wallet_item_id: accountId(31) },
      { planned_arrival: "07:52" },
      { departure_delay_min: 3 },
      { arrival_delay_min: null },
      { distance_m: 2200 },
      { detour: true },
      { vehicle_number: "4322" },
      { note: null },
      { route_id: null },
      { to_stop_id: once.stops[1]!.id },
      { line_id: once.lines[1]!.id },
    ];
    for (const change of changes) {
      const changed = { ...once, rides: once.rides.map((ride) => (ride.id === mine.id ? { ...ride, ...change } : ride)) };
      expect(planned(frozenFile(), changed).conflicts, JSON.stringify(change)).toHaveLength(1);
    }
  });

  it("is the same ride whatever the server says of where its distance came from", () => {
    const catalogue = { ...once, rides: once.rides.map((ride) => (ride.id === mine.id ? { ...ride, distance_source: "catalogue" as const } : ride)) };

    expect(planned(frozenFile(), catalogue).conflicts).toEqual([]);
  });

  it("is shown next to the account's ride, and the account's ride stays without a choice", () => {
    const result = planned(frozenFile(), other);

    expect(result.conflicts).toEqual([
      {
        ride_id: mine.id,
        version: 50,
        file_ride_id: fileId(42),
        without_route: false,
        without_product: true,
        account: { line_id: once.lines[0]!.id, from_stop_id: once.stops[0]!.id, to_stop_id: once.stops[2]!.id, route_id: once.routes[0]!.id },
      },
    ]);
    expect(result.rides).toEqual([]);
    expect(result.counts.rides).toMatchObject({ added: 0, present: 2, replaced: 0, kept: 1 });
    // Only a ride that is written counts as losing its product.
    expect(result.counts.rides_without_product).toBe(0);
  });

  it("takes the place of the account's ride when the Turfer keeps the file's, on the version the Turfer saw", () => {
    const result = planned(frozenFile(), other, { keepFile: [{ ride_id: mine.id, version: 50 }] });

    expect(result.rides).toHaveLength(1);
    expect(result.rides[0]!.id).toBe(mine.id);
    expect(result.rides[0]!.write).toMatchObject({ note: "Vol", base_version: 50 });
    expect(result.counts.rides).toMatchObject({ replaced: 1, kept: 0 });
    expect(result.conflicts).toHaveLength(1);
    expect(applied(other, result).rides.find((ride) => ride.id === mine.id)!.note).toBe("Vol");
  });

  it("takes the place of the account's ride also without a note: the account's note goes, as the file says", () => {
    const file = frozenFile();
    const withoutNote = { ...file, rides: file.rides.map((ride) => (ride.id === fileId(42) ? { ...ride, note: null } : ride)) };
    const result = planned(withoutNote, other, { keepFile: [{ ride_id: mine.id, version: 50 }] });

    expect(result.rides[0]!.write).toMatchObject({ note: null, base_version: 50 });
    expect(applied(other, result).rides.find((ride) => ride.id === mine.id)!.note).toBeNull();
  });

  // A file made where the key could not open a ride's note says nothing of
  // that note: the ride is null with note_unreadable. The account's note
  // stays, and a note alone is no question.
  describe("whose note the file could not open", () => {
    const silent = (changes: Partial<ExportFile["rides"][number]> = {}, id = fileId(42)) => {
      const file = frozenFile();
      return { ...file, rides: file.rides.map((ride) => (ride.id === id ? { ...ride, note: null, note_unreadable: true, ...changes } : ride)) };
    };

    it("is the same ride when nothing but the note differs", () => {
      const result = planned(silent(), other);

      expect(result.conflicts).toEqual([]);
      expect(result.rides).toEqual([]);
      expect(result.counts.rides).toMatchObject({ present: 3, kept: 0 });
    });

    it("keeps the account's note when the Turfer keeps the file's ride for another difference", () => {
      const file = silent({ vehicle_number: "5555" });
      expect(planned(file, other).conflicts).toHaveLength(1);
      const result = planned(file, other, { keepFile: [{ ride_id: mine.id, version: 50 }] });

      expect(result.rides[0]!.write).toMatchObject({ note: "Mijn rit", vehicle_number: "5555" });
      expect(applied(other, result).rides.find((ride) => ride.id === mine.id)).toMatchObject({ note: "Mijn rit", vehicle_number: "5555" });
    });

    it("keeps a note the account cannot open either: the write leaves it out", () => {
      const unopened = { ...once, rides: once.rides.map((ride) => (ride.id === mine.id ? { ...ride, note: null, note_unreadable: true, version: 50 } : ride)) };
      expect(planned(silent(), unopened).conflicts).toEqual([]);
      const result = planned(silent({ vehicle_number: "5555" }), unopened, { keepFile: [{ ride_id: mine.id, version: 50 }] });

      expect(result.rides[0]!.write).toMatchObject({ note: null, vehicle_number: "5555" });
      expect(applied(unopened, result).rides.find((ride) => ride.id === mine.id)).toMatchObject({ note: null, note_unreadable: true });
    });

    it("is the same ride without a departure too, when nothing but the note differs", () => {
      const loose = once.rides.find((ride) => ride.planned_departure === null)!;
      const noted = { ...once, rides: once.rides.map((ride) => (ride.id === loose.id ? { ...ride, note: "Mijn losse rit" } : ride)) };
      const result = planned(silent({}, fileId(43)), noted);

      expect(result.rides).toEqual([]);
      expect(result.counts.rides).toMatchObject({ added: 0, present: 3 });
    });

    // Two rides without a departure that differ only in their note: the
    // file's exact copy of one must find that one, whichever ride of the
    // file comes first, or the account gets that ride twice.
    it("never takes the account's ride that another ride of the file is exactly", () => {
      const loose = once.rides.find((ride) => ride.planned_departure === null)!;
      const twins = {
        ...once,
        rides: [...once.rides.map((ride) => (ride.id === loose.id ? { ...ride, note: "Eerste" } : ride)), { ...loose, id: accountId(90), note: "Tweede", version: 90 }],
      };
      const file = frozenFile();
      const fileLoose = file.rides.find((ride) => ride.id === fileId(43))!;
      for (const [exact, silentId] of [
        [fileId(61), fileId(60)],
        [fileId(60), fileId(61)],
      ] as const) {
        const rides = [
          ...file.rides.filter((ride) => ride.id !== fileId(43)),
          { ...fileLoose, id: exact, note: "Eerste" },
          { ...fileLoose, id: silentId, note: null, note_unreadable: true },
        ];
        const result = planned({ ...file, rides }, twins);

        expect(result.rides, `the exact ride ${exact}`).toEqual([]);
        expect(result.counts.rides).toMatchObject({ added: 0, present: 4 });
      }
    });

    it("keeps the file's readable note over a note the account cannot open: only the file's flag counts", () => {
      const unopened = { ...once, rides: once.rides.map((ride) => (ride.id === mine.id ? { ...ride, note: null, note_unreadable: true, version: 50 } : ride)) };
      expect(planned(frozenFile(), unopened).conflicts).toHaveLength(1);
      const result = planned(frozenFile(), unopened, { keepFile: [{ ride_id: mine.id, version: 50 }] });

      expect(result.rides[0]!.write).toMatchObject({ note: "Vol" });
      expect(applied(unopened, result).rides.find((ride) => ride.id === mine.id)).toMatchObject({ note: "Vol", note_unreadable: false });
    });
  });

  it("takes the place of the account's ride on a full day: it takes no room of its own", () => {
    const onDay = other.rides.filter((ride) => ride.service_date === mine.service_date).length;
    const result = planned(frozenFile(), other, { rules: { rides_per_day: onDay }, keepFile: [{ ride_id: mine.id, version: 50 }] });

    expect(result.counts.rides).toMatchObject({ replaced: 1, day_full: 0 });
    expect(applied(other, result, { ...rules, rides_per_day: onDay }).rides).toHaveLength(other.rides.length);
  });

  it("says what the file's ride would lose if it took the account's place: its route and its product", () => {
    const file = frozenFile();
    // The route of the file lacks the ride's last stop: it cannot come along.
    file.routes[0] = { ...file.routes[0]!, stop_ids: [fileId(11), fileId(12)] };
    const result = planned(file, other);

    expect(result.conflicts).toMatchObject([{ ride_id: mine.id, without_route: true, without_product: true }]);
    const kept = planned(frozenFile(), { ...other, wallet: [walletRow(31, { id: fileId(31) })] });
    expect(kept.conflicts).toMatchObject([{ without_route: false, without_product: false }]);
  });

  it("names the rows of the account the file's ride would take, and none for a row that comes from the file", () => {
    const fromFile = { ...once, rides: other.rides, routes: [] };

    expect(planned(frozenFile(), other).conflicts[0]?.account.route_id).toBe(once.routes[0]!.id);
    expect(planned(frozenFile(), fromFile).conflicts[0]?.account).toMatchObject({ line_id: once.lines[0]!.id, route_id: null });
  });

  it("is a conflict when the account's ride changed after the Turfer chose", () => {
    expect(plan(frozenFile(), other, { keepFile: [{ ride_id: mine.id, version: 49 }] })).toEqual({ ok: false, code: "version_conflict" });
  });

  it("is a conflict when the chosen ride is no longer one", () => {
    expect(plan(frozenFile(), once, { keepFile: [{ ride_id: mine.id, version: mine.version }] })).toEqual({ ok: false, code: "version_conflict" });
    expect(plan(frozenFile(), once, { keepFile: [{ ride_id: accountId(404), version: 1 }] })).toEqual({ ok: false, code: "version_conflict" });
  });
});

describe("a ride without a departure", () => {
  it("is matched to the very same ride first, before a ride whose route did not land takes any", () => {
    // Two rides of the file, the same but for their route: the first one's
    // route lacks the ride's last stop, so it says nothing; the second has
    // route R. The account has both rides, the one on R first.
    const file = frozenFile();
    file.routes.push({ id: fileId(22), line_id: fileId(1), stop_ids: [fileId(11), fileId(12)] });
    const base = { ...file.rides[1]!, planned_departure: null, planned_arrival: null, wallet_item_id: null, note: null };
    file.rides = [
      { ...base, id: fileId(600), route_id: fileId(22) },
      { ...base, id: fileId(601), route_id: fileId(21) },
    ];
    const once = applied(emptyAccount(), planned({ ...file, rides: [] }, emptyAccount()));
    const routeR = once.routes.find((route) => route.stop_ids.length === 3)!;
    const [line, station, , church] = [once.lines[0]!, once.stops[0]!, once.stops[1]!, once.stops[2]!];
    const mine = { line_id: line.id, from_stop_id: station.id, to_stop_id: church.id, planned_departure: null, planned_arrival: null, vehicle_number: "4321", departure_delay_min: 1, arrival_delay_min: 2 };
    const account = { ...once, rides: [rideRow(1, { ...mine, route_id: routeR.id }), rideRow(2, { ...mine, route_id: null })] };
    const result = planned(file, account);

    expect(result.counts.rides).toMatchObject({ added: 0, present: 2 });
    expect(result.rides).toEqual([]);
  });

  it("finds both rides also when one says nothing of its route and the other nothing of its note", () => {
    // As above, but the second ride of the file has a note it could not
    // open: both rides are as vague, in another way. The first can be either
    // ride of the account, the second only the one on R; a greedy choice gave
    // the one on R to the first, and the second came in twice.
    const file = frozenFile();
    file.routes.push({ id: fileId(22), line_id: fileId(1), stop_ids: [fileId(11), fileId(12)] });
    const base = { ...file.rides[1]!, planned_departure: null, planned_arrival: null, wallet_item_id: null, note: null };
    const once = applied(emptyAccount(), planned({ ...file, rides: [] }, emptyAccount()));
    const routeR = once.routes.find((route) => route.stop_ids.length === 3)!;
    const [line, station, , church] = [once.lines[0]!, once.stops[0]!, once.stops[1]!, once.stops[2]!];
    const mine = { line_id: line.id, from_stop_id: station.id, to_stop_id: church.id, planned_departure: null, planned_arrival: null, vehicle_number: "4321", departure_delay_min: 1, arrival_delay_min: 2 };
    const account = { ...once, rides: [rideRow(1, { ...mine, route_id: routeR.id }), rideRow(2, { ...mine, route_id: null })] };
    for (const [vagueRoute, silentNote] of [
      [fileId(600), fileId(601)],
      [fileId(601), fileId(600)],
    ] as const) {
      file.rides = [
        { ...base, id: vagueRoute, route_id: fileId(22) },
        { ...base, id: silentNote, route_id: fileId(21), note_unreadable: true },
      ];
      const result = planned(file, account);

      expect(result.counts.rides, `the ride whose route says nothing: ${vagueRoute}`).toMatchObject({ added: 0, present: 2 });
      expect(result.rides).toEqual([]);
    }
  });

  it("gives the account's one ride to the file's ride that says everything, when a vaguer one fits it too", () => {
    const loose = applied(emptyAccount(), planned(frozenFile(), emptyAccount()));
    const account = { ...loose, rides: loose.rides.map((ride) => (ride.planned_departure === null ? { ...ride, note: "Eerste" } : ride)) };
    const file = frozenFile();
    const fileLoose = file.rides.find((ride) => ride.id === fileId(43))!;
    for (const [exact, silent] of [
      [fileId(61), fileId(60)],
      [fileId(60), fileId(61)],
    ] as const) {
      const rides = [
        ...file.rides.filter((ride) => ride.id !== fileId(43)),
        { ...fileLoose, id: exact, note: "Eerste" },
        { ...fileLoose, id: silent, note: null, note_unreadable: true },
      ];
      const result = planned({ ...file, rides }, account);

      // The exact ride is there; the vague one comes in, without a note.
      expect(result.counts.rides, `the exact ride ${exact}`).toMatchObject({ added: 1 });
      expect(result.rides.map(({ write }) => write.note)).toEqual([null]);
    }
  });

  it("is present only when the account has the very same ride, once for each", () => {
    const file = withRides([{ planned_departure: null }, { planned_departure: null }, { planned_departure: null, note: "Anders" }]);
    const once = applied(emptyAccount(), planned({ ...file, rides: [file.rides[0]!] }, emptyAccount()));
    const result = planned(file, once);

    expect(result.counts.rides).toMatchObject({ added: 2, present: 1 });
  });
});

describe("the rules for rides", () => {
  it("leaves out a ride later than today, and counts it", () => {
    const result = planned(withRides([{ service_date: "2026-12-21" }, { service_date: "2026-12-22" }]), emptyAccount());

    expect(result.rides.map(({ write }) => write.service_date)).toEqual(["2026-12-21"]);
    expect(result.counts.rides).toMatchObject({ added: 1, in_future: 1 });
  });

  it("leaves out what does not fit on a full day, the latest departures first, and counts them", () => {
    const file = withRides([{ planned_departure: "09:00" }, { planned_departure: null }, { planned_departure: "08:00" }, { planned_departure: "10:00" }]);
    const once = applied(emptyAccount(), planned({ ...file, rides: [] }, emptyAccount()));
    const account = { ...once, rides: [rideRow(1, { line_id: once.lines[0]!.id, from_stop_id: once.stops[0]!.id, to_stop_id: once.stops[1]!.id, planned_departure: "12:00" })] };
    const result = planned(file, account, { rules: { rides_per_day: 3 } });

    expect(result.rides.map(({ write }) => write.planned_departure)).toEqual(["08:00", "09:00"]);
    expect(result.counts.rides).toMatchObject({ added: 2, day_full: 2 });
  });

  it("leaves out the route of a ride when the route does not have the ride's stops, and counts it", () => {
    const file = frozenFile();
    file.routes[0] = { ...file.routes[0]!, stop_ids: [fileId(11), fileId(12)] };
    const result = planned(file, emptyAccount());

    expect(result.rides.find(({ write }) => write.planned_departure === "07:42")!.write.route_id).toBeNull();
    expect(result.counts.rides_without_route).toBe(1);
  });
});

describe("every write of a plan", () => {
  it("is a body the route of its kind takes, also for a file with every value at its limit", () => {
    const limits = readExport(JSON.parse(readFileSync(new URL("./export-v1-limits.json", import.meta.url), "utf8")));
    if (!limits.ok) throw new Error("the file with every value at its limit is not read");
    const result = planned(limits.file, emptyAccount(), { rules: { today: "2027-03-01", stops_per_route: 200, own_stops: 300 } });

    expect(writesOf(result)).toBeGreaterThan(200);
    for (const { write } of result.lines) expect(LineWrite.safeParse(write).success).toBe(true);
    for (const { write } of result.stops) expect(StopWrite.safeParse(write).success).toBe(true);
    for (const { write } of result.line_colors) expect(LineColorWrite.safeParse(write).success).toBe(true);
    for (const { write } of result.routes) expect(RouteWrite.safeParse(write).success).toBe(true);
    for (const { write } of result.segments) expect(SegmentWrite.safeParse(write).success).toBe(true);
    for (const { write } of result.rides) expect(RideWrite.safeParse(write).success, JSON.stringify(write)).toBe(true);
    expect(result.rides).toHaveLength(3);
  });
});

describe("the route of a ride", () => {
  it("is left out when the account has the route, by its id, on another line now", () => {
    const account: AccountRows = {
      ...emptyAccount(),
      lines: [lineRow(1, "3", "bus", { id: fileId(1) }), lineRow(2, "9")],
      stops: [11, 12, 13].map((n) => stopRow(n, frozenFile().stops.find((stop) => stop.id === fileId(n))!.name, n === 13 ? "Voorbeeldgem" : null, { id: fileId(n) })),
      routes: [routeRow(21, accountId(2), [fileId(11), fileId(12), fileId(13)], { id: fileId(21) })],
    };
    const result = planned(frozenFile(), account);
    const ride = result.rides.find(({ write }) => write.planned_departure === "07:42")!.write;

    expect(ride).toMatchObject({ line_id: fileId(1), route_id: null });
    expect(result.counts.rides_without_route).toBe(1);
  });
});

describe("the limits of the account", () => {
  it("refuse the whole import when it would add more than the account may have", () => {
    expect(plan(frozenFile(), emptyAccount(), { rules: { own_lines: 1 } })).toEqual({ ok: false, code: "line_limit_reached" });
    expect(plan(frozenFile(), emptyAccount(), { rules: { own_stops: 2 } })).toEqual({ ok: false, code: "stop_limit_reached" });
    expect(plan(frozenFile(), emptyAccount(), { rules: { own_routes: 0 } })).toEqual({ ok: false, code: "route_limit_reached" });
    expect(plan(frozenFile(), emptyAccount(), { rules: { own_segments: 1 } })).toEqual({ ok: false, code: "segment_limit_reached" });
    expect(plan(frozenFile(), emptyAccount(), { rules: { stops_per_route: 2 } })).toEqual({ ok: false, code: "route_too_long" });
  });

  it("refuse only a kind the import adds to: an account over a limit still takes rides on what it has", () => {
    const once = applied(emptyAccount(), planned({ ...frozenFile(), rides: [] }, emptyAccount()));
    const result = plan(frozenFile(), once, { rules: { own_lines: 0, own_stops: 0, own_routes: 0, own_segments: 0 } });

    expect(result.ok && result.plan.counts.rides.added).toBe(3);
  });

  it("count the lines and stops the account has, also those the file does not name", () => {
    const account: AccountRows = { ...emptyAccount(), lines: [lineRow(1, "9")], stops: [stopRow(1, "Elders")] };

    expect(plan(frozenFile(), account, { rules: { own_lines: 2 } })).toEqual({ ok: false, code: "line_limit_reached" });
    expect(plan(frozenFile(), account, { rules: { own_stops: 3 } })).toEqual({ ok: false, code: "stop_limit_reached" });
    expect(plan(frozenFile(), account, { rules: { own_lines: 3, own_stops: 4 } }).ok).toBe(true);
  });

  it("count what the account has already, and a segment that comes back", () => {
    const once = applied(emptyAccount(), planned(frozenFile(), emptyAccount()));
    const wiped = { ...once, segments: once.segments.map((segment) => ({ ...segment, deleted: true })) };

    expect(plan(frozenFile(), once, { rules: { own_lines: 2, own_stops: 3, own_routes: 1, own_segments: 2 } }).ok).toBe(true);
    expect(plan(frozenFile(), wiped, { rules: { own_segments: 1 } })).toEqual({ ok: false, code: "segment_limit_reached" });
  });
});

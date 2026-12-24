// The export format of Turfer: a JSON file with a version number, so that an
// export of an older Turfer can still be read later. A file that is not an
// export of Turfer, or a damaged one, is refused whole: nothing of it is read.
// Invented data only.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ExportImpossible, exportFormat, exportOf, exportVersion, parseExport, readExport } from "@turfer/core";
import {
  accountId,
  colourRow,
  emptyAccount,
  fileId,
  frozenFile,
  frozenText,
  lineRow,
  rideRow,
  routeRow,
  segmentRow,
  stopRow,
  walletRow,
} from "./import-account.ts";

// A copy of the frozen file to break in one place.
type Row = Record<string, unknown>;
interface Raw {
  [key: string]: unknown;
  lines: Row[];
  stops: Row[];
  routes: Row[];
  segments: Row[];
  wallet: Row[];
  rides: Row[];
}
const copy = () => JSON.parse(frozenText()) as Raw;

describe("the file of version 1", () => {
  it("never changes: a Turfer may have saved one, and it must stay readable", () => {
    // Change the format with a new version, never this file.
    expect(createHash("sha256").update(frozenText()).digest("hex")).toBe("48f4a5f5655d528152494f613f13e179b627381657dfef59f8a1cd67c0e16364");
  });

  it("is read by this Turfer, whatever version it writes now", () => {
    const file = frozenFile();

    expect(exportVersion).toBeGreaterThanOrEqual(1);
    expect(file.version).toBe(exportVersion);
    expect(file.lines.map((line) => line.public_number)).toEqual(["3", "70a"]);
    expect(file.rides.map((ride) => ride.id)).toEqual([fileId(41), fileId(42), fileId(43), fileId(44)]);
    expect(file.wallet).toHaveLength(1);
  });

  it("is read from its text, as a browser reads the file someone picks", () => {
    const reading = parseExport(frozenText());

    expect(reading.ok && reading.file.rides).toHaveLength(4);
  });
});

describe("the file of version 1 with every value at its limit", () => {
  const limits = new URL("./export-v1-limits.json", import.meta.url);
  const text = () => readFileSync(limits, "utf8");

  it("never changes either", () => {
    expect(createHash("sha256").update(text()).digest("hex")).toBe("69aa05a5eb4af605bcacdf280693d9e0cd7e0ed0980abc7a9f93a0dd12c2a205");
  });

  it("is read: version 1 keeps its own rules, whatever the rules of the API become", () => {
    const reading = parseExport(text());

    expect(reading.ok).toBe(true);
    if (!reading.ok) return;
    expect(reading.file.routes[0]!.stop_ids).toHaveLength(200);
    expect(reading.file.rides.map((ride) => [ride.departure_delay_min, ride.arrival_delay_min])).toEqual([
      [-1440, 1440],
      [0, null],
      [null, null],
    ]);
  });
});

describe("a file that is not an export of Turfer", () => {
  it("says so, also for the backup of another app or a file of no JSON at all", () => {
    for (const value of [null, [], "text", 3, {}, { app: "another-app", v: 2, rides: [] }, { format: "other", version: 1 }]) {
      expect(readExport(value), JSON.stringify(value)).toEqual({ ok: false, reason: "not_turfer" });
    }
  });
});

describe("a file of a newer Turfer", () => {
  it("is not read, and says that this Turfer is older than the file", () => {
    expect(readExport({ ...copy(), version: exportVersion + 1 })).toEqual({ ok: false, reason: "newer" });
  });
});

describe("a damaged file", () => {
  const damaged = (change: (file: ReturnType<typeof copy>) => void) => {
    const file = copy();
    change(file);
    return readExport(file);
  };

  it("is refused whole when its text is cut off or empty", () => {
    const text = frozenText();

    expect(parseExport(text.slice(0, text.length / 2))).toEqual({ ok: false, reason: "damaged" });
    expect(parseExport("")).toEqual({ ok: false, reason: "damaged" });
  });

  it("is refused whole when its version is no version", () => {
    for (const version of [undefined, 0, -1, 1.5, "1", null]) {
      expect(readExport({ ...copy(), version }), String(version)).toEqual({ ok: false, reason: "damaged" });
    }
  });

  it("is refused whole when a list is missing or a value breaks its rules", () => {
    const cases: [string, (file: ReturnType<typeof copy>) => void][] = [
      ["no rides", (file) => Reflect.deleteProperty(file, "rides")],
      ["a ride without a day", (file) => Reflect.deleteProperty(file.rides[1]!, "service_date")],
      ["a day that is no day", (file) => (file.rides[1]!["service_date"] = "2026-13-02")],
      ["a delay of more than a day", (file) => (file.rides[1]!["departure_delay_min"] = 1441)],
      ["a note that is too long", (file) => (file.rides[1]!["note"] = "x".repeat(31))],
      ["a ride from a stop to itself", (file) => (file.rides[1]!["to_stop_id"] = fileId(11))],
      ["an id that is no id", (file) => (file.lines[0]!["id"] = "line-3")],
      ["a colour that is no colour", (file) => (file.lines[0]!["color"] = "red")],
      ["a mode that is no mode", (file) => (file.lines[0]!["mode"] = "train")],
      ["a stop without a name", (file) => (file.stops[0]!["name"] = " ")],
      ["a stop without a letter or a digit", (file) => (file.stops[0]!["name"] = "–!?")],
      ["a route with a stop twice", (file) => (file.routes[0]!["stop_ids"] = [fileId(11), fileId(12), fileId(11)])],
      ["a segment that knows nothing", (file) => Object.assign(file.segments[0]!, { distance_m: null, duration_s: null })],
      ["a segment from a stop to itself", (file) => (file.segments[0]!["stop_b_id"] = fileId(11))],
      // Postgres stores no NUL in text: such a file could never be written.
      ["a NUL in a line number", (file) => (file.lines[0]!["public_number"] = "3\u0000")],
      ["a NUL in the name of a stop", (file) => (file.stops[0]!["name"] = "Teststad\u0000Station")],
      ["a NUL in a municipality", (file) => (file.stops[2]!["municipality"] = "Voorbeeld\u0000gem")],
      ["a NUL in a vehicle number", (file) => (file.rides[1]!["vehicle_number"] = "43\u000021")],
      ["a NUL in the name of a pass", (file) => (file.wallet[0]!["name"] = "Test\u0000pas")],
      ["a pass that ends before it starts", (file) => (file.wallet[0]!["last_day"] = "2026-11-30")],
    ];
    for (const [name, change] of cases) {
      expect(damaged(change), name).toEqual({ ok: false, reason: "damaged" });
    }
  });

  it("is refused whole when a row points at something the file does not have", () => {
    const cases: [string, (file: ReturnType<typeof copy>) => void][] = [
      ["a ride on a line that is missing", (file) => (file.rides[2]!["line_id"] = fileId(9))],
      ["a ride from a stop that is missing", (file) => (file.rides[1]!["from_stop_id"] = fileId(19))],
      ["a ride on a route that is missing", (file) => (file.rides[1]!["route_id"] = fileId(29))],
      ["a ride on a route of another line", (file) => (file.rides[1]!["line_id"] = fileId(2))],
      ["a ride with a product that is missing", (file) => (file.rides[1]!["wallet_item_id"] = fileId(39))],
      ["a route of a line that is missing", (file) => (file.routes[0]!["line_id"] = fileId(9))],
      ["a route through a stop that is missing", (file) => (file.routes[0]!["stop_ids"] = [fileId(11), fileId(19)])],
      ["a segment of a stop that is missing", (file) => (file.segments[0]!["stop_b_id"] = fileId(19))],
      ["a segment from a stop that is missing", (file) => (file.segments[0]!["stop_a_id"] = fileId(10))],
      ["a ride to a stop that is missing", (file) => (file.rides[1]!["to_stop_id"] = fileId(19))],
    ];
    for (const [name, change] of cases) {
      expect(damaged(change), name).toEqual({ ok: false, reason: "damaged" });
    }
  });

  it("is refused whole when it holds what no account can hold", () => {
    const cases: [string, (file: ReturnType<typeof copy>) => void][] = [
      ["one id for two rides", (file) => (file.rides[2]!["id"] = fileId(42))],
      ["one id for two lines", (file) => (file.lines[1]!["id"] = fileId(1))],
      ["one id for two stops", (file) => (file.stops[1]!["id"] = fileId(11))],
      ["one id for two routes", (file) => file.routes.push({ ...file.routes[0]!, stop_ids: [fileId(11), fileId(12)] })],
      ["one id for two products", (file) => file.wallet.push({ ...file.wallet[0]!, name: "Andere pas" })],
      ["two rides that leave at one time on one day", (file) => Object.assign(file.rides[2]!, { planned_departure: "07:42" })],
      ["two stops that are one stop", (file) => (file.stops[1]!["name"] = "TESTSTAD  station")],
      ["one pair of stops twice", (file) => Object.assign(file.segments[1]!, { stop_a_id: fileId(11), stop_b_id: fileId(12) })],
      ["one pair of stops in the other order", (file) => Object.assign(file.segments[1]!, { stop_a_id: fileId(12), stop_b_id: fileId(11) })],
    ];
    for (const [name, change] of cases) {
      expect(damaged(change), name).toEqual({ ok: false, reason: "damaged" });
    }
  });

  it("keeps two lines with one number and one kind: the API allows them", () => {
    const file = copy();
    file.lines.push({ id: fileId(3), public_number: "3", mode: "bus", color: null });

    expect(readExport(file).ok).toBe(true);
  });

  it("keeps a note with a NUL in it: the server stores a note sealed, so an account can have one", () => {
    const file = copy();
    file.rides[1]!["note"] = "V\u0000l";

    expect(readExport(file).ok).toBe(true);
  });

  it("keeps what an account does hold: one departure on two days, one name in two municipalities", () => {
    const file = copy();
    file.rides[3]!["planned_departure"] = "07:42";
    file.stops.push({ id: fileId(14), name: "Kerk", municipality: "Teststad" });
    // The name and the municipality never run together into one name.
    file.stops.push({ id: fileId(15), name: "Markt", municipality: "Oost" }, { id: fileId(16), name: "Marktoost", municipality: null });

    expect(readExport(file).ok).toBe(true);
  });

  it("is refused whole, never thrown, when a great many rows are broken", () => {
    // zod lists every broken field; with enough of them it once ran out of stack.
    const empty = { ...copy(), rides: Array.from({ length: 20_000 }, () => ({})) };

    expect(readExport(empty)).toEqual({ ok: false, reason: "damaged" });
    expect(parseExport(JSON.stringify(empty))).toEqual({ ok: false, reason: "damaged" });
  });

  it("is refused at its first broken row: the rest is never looked at", () => {
    // Listing every broken field of 100,000 rows filled the memory of the
    // server (review of pull request 2).
    let read = 0;
    const rows = new Proxy(
      Array.from({ length: 100_000 }, () => ({})),
      {
        get(target, key, receiver) {
          if (typeof key === "string" && /^\d+$/.test(key)) read++;
          return Reflect.get(target, key, receiver) as unknown;
        },
      },
    );

    expect(readExport({ ...copy(), rides: rows })).toEqual({ ok: false, reason: "damaged" });
    expect(read).toBeLessThan(10);
  });

  it("is refused whole, never thrown, whatever goes wrong while it is read", () => {
    const failing = {
      ...copy(),
      get rides(): never {
        throw new RangeError("Maximum call stack size exceeded");
      },
    };

    expect(readExport(failing)).toEqual({ ok: false, reason: "damaged" });
  });

  it("is refused whole when a list holds more rows than any account may", () => {
    const stops = Array.from({ length: 100_001 }, (_, n) => ({ id: `0190c8a0-0000-7000-9000-${String(n).padStart(12, "0")}`, name: `Halte ${String(n)}`, municipality: null }));

    expect(readExport({ ...copy(), stops, routes: [], segments: [], rides: [] })).toEqual({ ok: false, reason: "damaged" });
    expect(readExport({ ...copy(), stops: stops.slice(0, 1000), routes: [], segments: [], rides: [] }).ok).toBe(true);
  });
});

describe("the export of an account", () => {
  const station = accountId(11);
  const market = accountId(12);
  const church = accountId(13);
  const three = lineRow(1, "3");
  const account = {
    ...emptyAccount(),
    lines: [three, lineRow(2, "70a", "tram"), lineRow(3, "9", "bus", { deleted: true })],
    stops: [stopRow(11, "Teststad Station"), stopRow(12, "Teststad Markt"), stopRow(13, "Kerk", "Voorbeeldgem"), stopRow(14, "Weg", null, { deleted: true })],
    routes: [routeRow(21, three.id, [station, market, church]), routeRow(22, three.id, [church, station], { deleted: true })],
    segments: [segmentRow(station, market, 1200, 180), segmentRow(market, church, null, 240, { deleted: true })],
    line_colors: [colourRow(three.id, "#E40521"), colourRow(accountId(2), "#0056A4", { deleted: true }), colourRow(accountId(3), "#15882E")],
    wallet: [walletRow(31), walletRow(32, { deleted: true })],
    rides: [
      rideRow(42, { line_id: three.id, from_stop_id: station, to_stop_id: church, route_id: accountId(21), wallet_item_id: accountId(31), note: "Vol" }),
      rideRow(43, { line_id: three.id, from_stop_id: church, to_stop_id: station, route_id: accountId(22), wallet_item_id: accountId(32), planned_departure: "16:10" }),
      rideRow(44, { line_id: three.id, from_stop_id: market, to_stop_id: station, planned_departure: "17:05", note: null, note_unreadable: true }),
      rideRow(45, { line_id: three.id, from_stop_id: market, to_stop_id: station, planned_departure: "18:05", deleted: true }),
    ],
  };

  it("holds what the account has, and nothing that was wiped", () => {
    const file = exportOf(account);

    expect(file.format).toBe(exportFormat);
    expect(file.version).toBe(exportVersion);
    expect(file.lines.map((line) => [line.public_number, line.color])).toEqual([
      ["3", "#E40521"],
      ["70a", null],
    ]);
    expect(file.stops.map((stop) => stop.id)).toEqual([church, market, station]);
    expect(file.routes.map((route) => route.id)).toEqual([accountId(21)]);
    expect(file.segments).toEqual([{ stop_a_id: station, stop_b_id: market, distance_m: 1200, duration_s: 180 }]);
    expect(file.wallet.map((item) => item.id)).toEqual([accountId(31)]);
    expect(file.rides.map((ride) => ride.id)).toEqual([accountId(42), accountId(43), accountId(44)]);
  });

  it("keeps a ride, without the route or the product that was wiped under it", () => {
    const ride = exportOf(account).rides.find((exported) => exported.id === accountId(43))!;

    expect(ride.route_id).toBeNull();
    expect(ride.wallet_item_id).toBeNull();
  });

  it("says of a note that the server could not open that there was one", () => {
    const ride = exportOf(account).rides.find((exported) => exported.id === accountId(44))!;

    expect(ride).toMatchObject({ note: null, note_unreadable: true });
  });

  it("is a file this Turfer reads again, the same", () => {
    const file = exportOf(account);

    expect(readExport(JSON.parse(JSON.stringify(file)))).toEqual({ ok: true, file });
  });

  it("refuses, loudly, a row that points at something the account never had", () => {
    // A line or stop of the catalogue (step 5.1), or a product that is no own
    // pass (step 5.9): the format moves to a new version for them.
    const unknown = accountId(999);
    const cases: [string, typeof account][] = [
      ["a ride on a line of the catalogue", { ...account, rides: [{ ...account.rides[0]!, line_id: unknown }] }],
      ["a ride from a stop of the catalogue", { ...account, rides: [{ ...account.rides[0]!, from_stop_id: unknown }] }],
      ["a ride on a route it never had", { ...account, rides: [{ ...account.rides[0]!, route_id: unknown }] }],
      ["a ride with a product it never had", { ...account, rides: [{ ...account.rides[0]!, wallet_item_id: unknown }] }],
      ["a route through a stop of the catalogue", { ...account, routes: [{ ...account.routes[0]!, stop_ids: [station, unknown] }] }],
      ["a segment of a stop of the catalogue", { ...account, segments: [segmentRow(station, unknown, 100, null)] }],
      ["the colour of a line of the catalogue", { ...account, line_colors: [colourRow(unknown, "#E40521")] }],
    ];
    for (const [name, broken] of cases) {
      expect(() => exportOf(broken), name).toThrow(ExportImpossible);
    }
  });

  it("refuses a file it could not read again", () => {
    // As if a rule of the API grew looser than version 1: a longer note.
    const longer = { ...account, rides: [{ ...account.rides[0]!, note: "x".repeat(31) }] };

    expect(() => exportOf(longer)).toThrow(ExportImpossible);
  });

  it("is the same file for the same account, whatever order the rows came in", () => {
    const shuffled = Object.fromEntries(Object.entries(account).map(([kind, rows]) => [kind, [...rows].reverse()])) as typeof account;

    expect(JSON.stringify(exportOf(shuffled))).toBe(JSON.stringify(exportOf(account)));
  });
});

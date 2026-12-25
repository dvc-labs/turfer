// The import of the played API is one transaction, as on the server: a
// write refused halfway leaves the account as it was. The plan foresees
// every rule of the writes, so no parity scenario reaches such a refusal;
// here an account the server could never hold (two rides at one departure)
// makes the last write fail. Invented data only.
import { describe, expect, it } from "vitest";
import { playedApi, playedId } from "./played-api.ts";
import { lines, rideOf, stops, today } from "./invented.ts";

// A ride as an export file holds it: without its version and tombstone.
function fileRide(ride: Record<string, unknown>) {
  const row = { ...ride };
  delete row["version"];
  delete row["deleted"];
  return row;
}

describe("the import of the played API", () => {
  it("leaves the account as it was when a write is refused halfway", () => {
    const twins = [rideOf(1), rideOf(2)];
    const api = playedApi({ today, lines: Object.values(lines), stops: Object.values(stops), rides: twins });
    const before = api.handle({ method: "GET", url: "/v1/changes?since=0" });
    const file = {
      format: "turfer",
      version: 1,
      lines: [{ id: playedId(900), public_number: "99", mode: "tram", color: null }],
      stops: Object.values(stops).map(({ id, name, municipality }) => ({ id, name, municipality })),
      routes: [],
      segments: [],
      wallet: [],
      rides: [fileRide({ ...rideOf(3), line_id: playedId(900) })],
    };
    const { cursor } = (before as { body: { cursor: number } }).body;
    const answer = api.handle({ method: "POST", url: "/v1/import", body: { file, keep_file: [{ ride_id: twins[1]!.id, version: twins[1]!.version }], base_cursor: cursor } });

    expect(answer).toMatchObject({ status: 409, body: { code: "ride_departure_taken" } });
    expect(api.state.lines).toHaveLength(Object.values(lines).length);
    expect(api.handle({ method: "GET", url: "/v1/changes?since=0" })).toEqual(before);
  });

  it("answers internal_error to an export of an account the format cannot hold yet, as the server does", () => {
    // A ride on a line the account does not have, such as one of the
    // catalogue (step 5.1).
    const api = playedApi({ today, lines: Object.values(lines), stops: Object.values(stops), rides: [rideOf(1, { line_id: playedId(901) })] });

    expect(api.handle({ method: "GET", url: "/v1/export" })).toEqual({ status: 500, body: { code: "internal_error" } });
  });
});

// The made-up rides of the golden test (tests/core/fixture.ts) as an account
// of the played API: the 29 rides within the "basic" pass, each logged with
// that pass, its lines and stops, and an age group with made-up tariffs that
// give the prices of that pass. With it, the statistics and payback screens
// show what the artefact showed for the same rides. Nothing here is real.
import type { Line, ProfileAgeGroup, Reward, Ride, Stop, Tariffs, WalletItem } from "@turfer/core";
import { inPass } from "@turfer/core";
import { passes, rows } from "../core/fixture.ts";
import { playedId } from "./played-api.ts";

// The day the screens are seen on: the last day of the pass, so that every
// ride of it lies before today.
export const goldenToday = "2027-01-03";

const lineNames = [...new Set(rows.map(([, , line]) => line))];
const stopNames = [...new Set(rows.flatMap(([, , , from, to]) => [from, to]))];

export const goldenLines: Line[] = lineNames.map((name, at) => ({
  id: playedId(300 + at),
  public_number: name,
  mode: name.startsWith("T") ? "tram" : "bus",
  version: 300 + at,
  deleted: false,
}));
export const goldenStops: Stop[] = stopNames.map((name, at) => ({ id: playedId(400 + at), name, municipality: null, version: 400 + at, deleted: false }));

const lineOf = (name: string) => goldenLines[lineNames.indexOf(name)]?.id ?? "";
const stopOf = (name: string) => goldenStops[stopNames.indexOf(name)]?.id ?? "";

export const goldenPass: WalletItem = {
  id: playedId(500),
  kind: "own",
  name: "Winterpas",
  price_cents: passes.basic.price_cents,
  first_day: passes.basic.first_day,
  last_day: passes.basic.last_day,
  minimum_rides: passes.basic.minimum_rides,
  version: 500,
  deleted: false,
};

export const goldenRides: Ride[] = rows
  .filter(([, day]) => inPass(passes.basic, day))
  .map(([, day, line, from, to, departure, arrival, departureDelay, arrivalDelay, km], at) => ({
    id: playedId(600 + at),
    service_date: day,
    line_id: lineOf(line),
    route_id: null,
    from_stop_id: stopOf(from),
    to_stop_id: stopOf(to),
    planned_departure: departure,
    planned_arrival: arrival,
    departure_delay_min: departureDelay,
    arrival_delay_min: arrivalDelay,
    distance_m: km === null ? null : Math.round(km * 1000),
    distance_source: km === null ? null : "manual",
    detour: false,
    vehicle_number: null,
    wallet_item_id: goldenPass.id,
    note: null,
    note_unreadable: false,
    version: 600 + at,
    deleted: false,
  }));

// One age group, a single ticket and a ride card of 8 rides, at the made-up
// prices of the "basic" pass.
export const goldenTariffs: Tariffs = {
  age_groups: [{ code: "invented", min_age: null, max_age: null, sort_order: 1 }],
  products: [
    { code: "single", kind: "single", rides: null, period_months: null },
    { code: "card", kind: "ride_card", rides: passes.basic.ride_card_rides, period_months: null },
  ],
  tariffs: [
    { product_code: "single", age_group_code: "invented", price_cents: passes.basic.single_cents, valid_from: "2026-01-01", valid_until: null },
    { product_code: "card", age_group_code: "invented", price_cents: passes.basic.ride_card_cents, valid_from: "2026-01-01", valid_until: null },
  ],
};

export const goldenAgeGroups: ProfileAgeGroup[] = [
  { id: playedId(700), age_group_code: "invented", valid_from: "2026-12-01", version: 700, deleted: false },
];

// The rewards of the artefact as migration 0014 puts them in the database.
const reward = (n: number, code: string, name: string, rule: Reward["rule"]): Reward => ({
  id: playedId(800 + n),
  code,
  name: { nl: name },
  explanation: null,
  rule,
  sort_order: n,
});
export const startRewards: Reward[] = [
  reward(1, "first_stop", "Eerste halte", { type: "ride_count", rides: 1 }),
  reward(2, "five_rides", "Vijf ritten", { type: "ride_count", rides: 5 }),
  reward(3, "minimum_goal", "Minimumdoel", { type: "pass_milestone", milestone: "minimum" }),
  reward(4, "smarter_than_singles", "Slimmer dan losse tickets", { type: "pass_milestone", milestone: "cheaper_than_single" }),
  reward(5, "paid_back", "Terugverdiend", { type: "pass_milestone", milestone: "paid_back" }),
  reward(6, "bonus_ride", "Bonusrit", { type: "pass_milestone", milestone: "bonus" }),
  reward(7, "two_lines", "Twee lijnen", { type: "distinct_lines", lines: 2 }),
  reward(8, "double_day", "Dubbele dag", { type: "rides_one_day", rides: 2 }),
  reward(9, "weekend_ride", "Weekendrit", { type: "weekend_ride" }),
  reward(10, "long_ride", "Rit van 30 min", { type: "ride_minutes", minutes: 30 }),
  reward(11, "transfer", "Overstapper", { type: "transfer", within_minutes: 60 }),
];

// Everything at once, for the played API.
export const goldenAccount = {
  lines: goldenLines,
  stops: goldenStops,
  rides: goldenRides,
  wallet: [goldenPass],
  ageGroups: goldenAgeGroups,
  tariffs: goldenTariffs,
  rewards: startRewards,
};

// What the model carries for the later app, the catalogue, the wallet,
// tariffs, Turfs, languages and the time zone. All data is made up.
import { randomUUID } from "node:crypto";
import { themeChoices } from "@turfer/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Env, freshDatabase, outcome } from "./harness.ts";

let env: Env;
let line: string;
let stops: [string, string, string];
beforeAll(async () => {
  env = await freshDatabase();
  ({ line, stops } = await env.catalogue());
});
afterAll(() => env.drop());

interface RideOptions {
  day?: string;
  departure?: string;
  metres?: number;
  wallet?: string;
}

async function ride(profile: string, options: RideOptions = {}) {
  const id = randomUUID();
  const r = await env.as(profile, (q) =>
    q(`insert into app.ride (id, profile_id, service_date, line_id, from_stop_id, to_stop_id, planned_departure, distance_m, distance_source, wallet_item_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning version`,
      [id, profile, options.day ?? "2026-12-14", line, stops[0], stops[1], options.departure ?? null, options.metres ?? null,
        options.metres === undefined ? null : "manual", options.wallet ?? null]),
  );
  return { id, version: r.rows[0]?.version as number };
}

describe("sync: ids from the client, versions, tombstones", () => {
  it("every write of a profile takes the next number, across tables", async () => {
    const p = await env.createProfile();
    const first = await ride(p);
    const favorite = await env.as(p, (q) =>
      q(`insert into app.favorite (id, profile_id, stop_id) values ($1, $2, $3) returning version`, [randomUUID(), p, stops[2]]),
    );
    const second = await ride(p);
    expect([favorite.rows[0]?.version, second.version]).toEqual([first.version + 1, first.version + 2]);
  });

  it("a device that sends an old version changes nothing and learns that it is behind", async () => {
    const p = await env.createProfile();
    const r = await ride(p);
    const update = `update app.ride set distance_m = $3, distance_source = 'manual' where id = $1 and version = $2 returning version`;
    const phone = await env.as(p, (q) => q(update, [r.id, r.version, 1400]));
    expect(phone.rowCount).toBe(1);
    const tablet = await env.as(p, (q) => q(update, [r.id, r.version, 3000]));
    expect(tablet.rowCount).toBe(0);
    const now = await env.as(p, (q) => q("select distance_m from app.ride where id = $1", [r.id]));
    expect(now.rows[0]?.distance_m).toBe(1400);
  });

  it("sending the same new ride twice gives one ride, as after a lost answer", async () => {
    const p = await env.createProfile();
    const id = randomUUID();
    const create = `insert into app.ride (id, profile_id, service_date, line_id, from_stop_id, to_stop_id)
      values ($1, $2, '2026-12-14', $3, $4, $5) on conflict (id) do nothing`;
    await env.as(p, (q) => q(create, [id, p, line, stops[0], stops[1]]));
    await env.as(p, (q) => q(create, [id, p, line, stops[0], stops[1]]));
    const n = await env.as(p, (q) => q("select count(*)::int as n from app.ride"));
    expect(n.rows[0]?.n).toBe(1);
  });

  it("deleting is a tombstone with a new version, so other devices hear of it", async () => {
    const p = await env.createProfile();
    const r = await ride(p);
    await env.as(p, (q) => q("update app.ride set deleted_at = now() where id = $1", [r.id]));
    const changes = await env.as(p, (q) =>
      q("select id, deleted_at is not null as gone from app.ride where version > $1", [r.version]),
    );
    expect(changes.rows).toEqual([{ id: r.id, gone: true }]);
  });

  it("writes of one profile at the same time get numbers in the order they commit", async () => {
    const p = await env.createProfile();
    const versions = await Promise.all(Array.from({ length: 8 }, () => ride(p).then((r) => r.version)));
    expect(new Set(versions).size).toBe(8);
    const clock = await env.as(p, (q) => q("select last_version from app.sync_clock"));
    expect(clock.rows[0]?.last_version).toBe(Math.max(...versions));
  });

  it("a ride's route runs on the ride's line", async () => {
    const p = await env.createProfile();
    const otherLine = await env.owner.query<{ id: string }>(
      `insert into app.line (source, source_id, public_number, mode) values ('delijn', $1, '35', 'bus') returning id`,
      [randomUUID()],
    );
    const route = async (onLine: unknown) =>
      (await env.owner.query<{ id: string }>(
        `insert into app.route (source, source_id, line_id) values ('delijn', $1, $2) returning id`,
        [randomUUID(), onLine],
      )).rows[0]?.id;
    const withRoute = async (routeId: unknown) =>
      env.as(p, (q) =>
        q(`insert into app.ride (id, profile_id, service_date, line_id, route_id, from_stop_id, to_stop_id)
           values ($1, $2, '2026-12-14', $3, $4, $5, $6)`, [randomUUID(), p, line, routeId, stops[0], stops[1]]),
      );
    expect(await outcome(async () => withRoute(await route(otherLine.rows[0]?.id))))
      .toMatch(/^23503 .*ride_route_on_line_fkey/);
    expect(await outcome(async () => withRoute(await route(line)))).toBe("ok");
  });

  it("an id cannot change after the fact", async () => {
    const p = await env.createProfile();
    const r = await ride(p);
    expect(await outcome(() => env.as(p, (q) => q("update app.ride set id = $1 where id = $2", [randomUUID(), r.id]))))
      .toBe("23514 id_immutable");
  });
});

describe("a profile", () => {
  // The same list as the API: system, light, dark and, since migration 0013,
  // Dark (OLED).
  it("takes a theme from the list, and nothing else", async () => {
    const p = await env.createProfile();
    const set = (theme: string) => outcome(() => env.owner.query("update app.profile set theme = $1 where id = $2", [theme, p]));

    for (const theme of themeChoices) expect(await set(theme), theme).toBe("ok");
    expect(await set("sepia")).toMatch(/^23514 .*profile_theme_check/);
  });
});

describe("a segment", () => {
  // 0 is what a timetable gives for less than a minute (0 to 59 seconds).
  it("may take 0 seconds, never fewer, and never a distance of 0", async () => {
    const p = await env.createProfile();
    const [a, b] = [stops[0], stops[1]].sort();
    const write = (distance: number | null, duration: number | null) =>
      outcome(() =>
        env.as(p, (q) =>
          q(`insert into app.segment (profile_id, stop_a_id, stop_b_id, distance_m, duration_s) values ($1, $2, $3, $4, $5)
             on conflict (profile_id, stop_a_id, stop_b_id) do update set distance_m = excluded.distance_m, duration_s = excluded.duration_s`,
          [p, a, b, distance, duration]),
        ),
      );

    expect(await write(600, 0)).toBe("ok");
    expect(await write(600, -1)).toMatch(/^23514 .*segment_duration_s_check/);
    expect(await write(0, 60)).toMatch(/^23514 .*segment_distance_m_check/);
  });
});

describe("time: rides as on the clock in Brussels", () => {
  it("what the rider types comes back unchanged, also on the night the clocks change", async () => {
    const p = await env.createProfile();
    const id = randomUUID();
    await env.as(p, (q) =>
      q(`insert into app.ride (id, profile_id, service_date, line_id, from_stop_id, to_stop_id, planned_departure, planned_arrival, departure_delay_min)
         values ($1, $2, '2027-03-28', $3, $4, $5, '01:50', '03:10', 4)`, [id, p, line, stops[0], stops[1]]),
    );
    const back = await env.as(p, (q) =>
      q("select service_date, planned_departure, planned_arrival, departure_delay_min from app.ride where id = $1", [id]),
    );
    expect(back.rows[0]).toEqual({
      service_date: "2027-03-28",
      planned_departure: "01:50:00",
      planned_arrival: "03:10:00",
      departure_delay_min: 4,
    });
  });

  it("refuses an hour that is not on the clock", async () => {
    const p = await env.createProfile();
    expect(await outcome(() => ride(p, { departure: "24:00" }))).toMatch(/^23514 /);
    expect(await outcome(() => ride(p, { departure: "25:10" }))).toMatch(/^22008 /);
    expect(await outcome(() => ride(p, { departure: "7u42" }))).toMatch(/^22007 /);
  });

  it("keeps server timestamps in UTC; their day in Brussels is asked for on purpose", async () => {
    const r = await env.pool("turfer_app").query<{ autumn: string; wrong: string }>(`select
      app.brussels_date('2026-10-24T22:30:00Z') as autumn,
      ('2026-10-24T22:30:00Z'::timestamptz)::date as wrong`);
    expect(r.rows[0]).toEqual({ autumn: "2026-10-25", wrong: "2026-10-24" });
  });

  it("hands a day to the server as the day itself, whatever the time zone of the machine", async () => {
    const p = await env.createProfile();
    const r = await ride(p, { day: "2027-03-28" });
    const back = await env.as(p, (q) => q("select service_date from app.ride where id = $1", [r.id]));
    expect(back.rows[0]?.service_date).toBe("2027-03-28");
  });
});

// What step 3.3 added before the first real ride: the mode and the operator
// of a line, where a ride's distance comes from, a vehicle number, the first
// day for rides, one ride per departure time, and a pass of one's own.
describe("lines and rides for the rides API", () => {
  const addLine = (mode: string | null, extra = "") =>
    env.owner.query<{ operator: string }>(
      `insert into app.line (source, source_id, public_number${mode === null ? "" : ", mode"}${extra ? ", operator" : ""})
       values ('delijn', $1, '1'${mode === null ? "" : ", $2"}${extra ? `, '${extra}'` : ""}) returning operator`,
      mode === null ? [randomUUID()] : [randomUUID(), mode],
    );

  it("a line is a bus or a tram, and every writer says which", async () => {
    expect(await outcome(() => addLine("bus"))).toBe("ok");
    expect(await outcome(() => addLine("tram"))).toBe("ok");
    expect(await outcome(() => addLine("metro"))).toMatch(/^23514 /);
    expect(await outcome(() => addLine(null))).toMatch(/^23502 /);
  });

  it("a line is run by De Lijn unless it says otherwise, as a code", async () => {
    expect((await addLine("tram")).rows[0]?.operator).toBe("delijn");
    expect((await addLine("bus", "tec")).rows[0]?.operator).toBe("tec");
    expect(await outcome(() => addLine("bus", "De Lijn"))).toMatch(/^23514 /);
  });

  it("no ride before 1 December 2026 (Brussels): the database is the second lock", async () => {
    const p = await env.createProfile();
    expect(await outcome(() => ride(p, { day: "2026-11-30", departure: "23:59" }))).toMatch(/^23514 .*ride_first_day_check/);
    expect(await outcome(() => ride(p, { day: "2026-12-01", departure: "00:00" }))).toBe("ok");
  });

  it("two rides of one account do not leave at the same time on the same day; a wiped ride frees its time", async () => {
    const p = await env.createProfile();
    const other = await env.createProfile();
    const first = await ride(p, { departure: "07:42" });

    expect(await outcome(() => ride(p, { departure: "07:42" }))).toMatch(/^23505 .*ride_departure_key/);
    expect(await outcome(() => ride(p, { departure: "07:42", day: "2026-12-15" }))).toBe("ok");
    expect(await outcome(() => ride(other, { departure: "07:42" }))).toBe("ok");
    // Without a time there is nothing to compare.
    expect(await outcome(() => ride(p))).toBe("ok");
    expect(await outcome(() => ride(p))).toBe("ok");

    await env.as(p, (q) => q("update app.ride set deleted_at = now() where id = $1", [first.id]));
    expect(await outcome(() => ride(p, { departure: "07:42" }))).toBe("ok");
  });

  it("a distance says where it comes from, and only a distance does", async () => {
    const p = await env.createProfile();
    const write = (metres: number | null, source: string | null) =>
      env.as(p, (q) =>
        q(`insert into app.ride (id, profile_id, service_date, line_id, from_stop_id, to_stop_id, distance_m, distance_source)
           values ($1, $2, '2026-12-14', $3, $4, $5, $6, $7)`, [randomUUID(), p, line, stops[0], stops[1], metres, source]),
      );

    expect(await outcome(() => write(5200, "manual"))).toBe("ok");
    expect(await outcome(() => write(5200, "catalogue"))).toBe("ok");
    expect(await outcome(() => write(null, null))).toBe("ok");
    expect(await outcome(() => write(5200, null))).toMatch(/^23514 /);
    expect(await outcome(() => write(null, "manual"))).toMatch(/^23514 /);
    expect(await outcome(() => write(5200, "estimate"))).toMatch(/^23514 /);
  });

  it("the distance of a ride is described as never estimated", async () => {
    const comment = await env.owner.query<{ text: string }>(
      `select col_description('app.ride'::regclass, attnum) as text from pg_attribute
       where attrelid = 'app.ride'::regclass and attname = 'distance_m'`,
    );
    expect(comment.rows[0]?.text).toMatch(/catalogue/);
    expect(comment.rows[0]?.text).toMatch(/never estimated/i);
  });

  it("a vehicle number is short text, or nothing", async () => {
    const p = await env.createProfile();
    const write = (number: string | null) =>
      env.as(p, (q) =>
        q(`insert into app.ride (id, profile_id, service_date, line_id, from_stop_id, to_stop_id, vehicle_number)
           values ($1, $2, '2026-12-14', $3, $4, $5, $6)`, [randomUUID(), p, line, stops[0], stops[1], number]),
      );

    expect(await outcome(() => write("2318"))).toBe("ok");
    expect(await outcome(() => write(null))).toBe("ok");
    expect(await outcome(() => write(""))).toMatch(/^23514 /);
    expect(await outcome(() => write("x".repeat(21)))).toMatch(/^23514 /);
  });

  // A note is at most 30 characters and arrives encrypted. The database
  // cannot read it, but it can refuse anything far longer than such a note.
  it("a note is never longer than an encrypted note of 30 characters", async () => {
    const p = await env.createProfile();
    const write = (note: string) =>
      env.as(p, (q) =>
        q(`insert into app.ride (id, profile_id, service_date, line_id, from_stop_id, to_stop_id, note)
           values ($1, $2, '2026-12-14', $3, $4, $5, $6)`, [randomUUID(), p, line, stops[0], stops[1], note]),
      );

    expect(await outcome(() => write(`$ba$1$${"0".repeat(300)}`))).toBe("ok");
    expect(await outcome(() => write(`$ba$1$${"0".repeat(500)}`))).toMatch(/^23514 .*ride_note_size_check/);
  });

  it("a pass of one's own has a name, a price, its days and a goal, and no product; one can have several", async () => {
    const p = await env.createProfile();
    const own = (fields: Record<string, unknown> = {}) => {
      const pass = { name: "Winterpas", price_cents: 3100, start_date: "2026-12-06", end_date: "2027-01-05", minimum_rides: 10, ...fields };
      const id = randomUUID();
      return env.as(p, (q) =>
        q(`insert into app.wallet_item (id, profile_id, product_kind, name, price_cents, start_date, end_date, minimum_rides)
           values ($1, $2, 'own', $3, $4, $5, $6, $7)`,
          [id, p, pass.name, pass.price_cents, pass.start_date, pass.end_date, pass.minimum_rides]),
      ).then(() => id);
    };

    expect(await outcome(() => own())).toBe("ok");
    expect(await outcome(() => own({ name: "Tweede pas" }))).toBe("ok");
    expect(await outcome(() => own({ end_date: "2026-12-06" }))).toBe("ok");
    expect(await outcome(() => ride(p))).toBe("ok");
    for (const wrong of [
      { name: null },
      { name: "" },
      { price_cents: null },
      { price_cents: -1 },
      { start_date: null },
      { end_date: null },
      { end_date: "2026-12-05" },
      { minimum_rides: 0 },
      { minimum_rides: 41 },
    ]) {
      expect(await outcome(() => own(wrong)), JSON.stringify(wrong)).toMatch(/^23514 /);
    }
    const pass = await own();
    expect(await outcome(() => ride(p, { wallet: pass }))).toBe("ok");
  });

  it("a pass of one's own names no product, and a product in the wallet names one", async () => {
    const p = await env.createProfile();
    const card = await env.owner.query<{ id: string }>(
      `insert into app.product (code, kind, rides) values ($1, 'ride_card', 10) returning id`,
      [`card_${randomUUID().slice(0, 8)}`],
    );
    const add = (productId: unknown, kind: string) =>
      env.as(p, (q) =>
        q(`insert into app.wallet_item (id, profile_id, product_id, product_kind, name, price_cents, start_date, end_date, minimum_rides)
           values ($1, $2, $3, $4, 'Pas', 100, '2026-12-01', '2026-12-31', 5)`, [randomUUID(), p, productId, kind]),
      );

    expect(await outcome(() => add(card.rows[0]?.id, "own"))).toMatch(/^23(514|503) /);
    expect(await outcome(() => add(null, "ride_card"))).toMatch(/^23514 /);
  });
});

describe("wallet and tariffs", () => {
  async function product(kind: string, extra: { rides?: number; months?: number } = {}) {
    const r = await env.owner.query<{ id: string }>(
      `insert into app.product (code, kind, rides, period_months) values ($1, $2, $3, $4) returning id`,
      [`${kind}_${randomUUID().slice(0, 8)}`, kind, extra.rides ?? null, extra.months ?? null],
    );
    return r.rows[0]?.id as string;
  }
  const addItem = (profile: string, productId: string, kind: string, start: string | null = null) =>
    env.as(profile, (q) =>
      q(`insert into app.wallet_item (id, profile_id, product_id, product_kind, start_date) values ($1, $2, $3, $4, $5)`,
        [randomUUID(), profile, productId, kind, start]),
    );

  it("a subscription needs its start date, and a product cannot pretend to be of another kind", async () => {
    const p = await env.createProfile();
    const subscription = await product("period", { months: 3 });
    expect(await outcome(() => addItem(p, subscription, "period"))).toMatch(/^23514 .*wallet_item_period_start/);
    expect(await outcome(() => addItem(p, subscription, "period", "2026-12-01"))).toBe("ok");
    expect(await outcome(() => addItem(p, subscription, "ride_card"))).toMatch(/^23503 /);
  });

  it("a subscription lasts 1, 3 or 12 months", async () => {
    expect(await outcome(() => product("period", { months: 6 }))).toMatch(/^23514 /);
  });

  it("a ride cannot use someone else's ride card", async () => {
    const owner = await env.createProfile();
    const other = await env.createProfile();
    const card = await product("ride_card", { rides: 10 });
    const item = randomUUID();
    await env.as(owner, (q) =>
      q(`insert into app.wallet_item (id, profile_id, product_id, product_kind) values ($1, $2, $3, 'ride_card')`, [item, owner, card]),
    );
    expect(await outcome(() => ride(other, { wallet: item }))).toBe("23503 reference_not_found");
    expect(await outcome(() => ride(owner, { wallet: item }))).toBe("ok");
  });

  it("refuses two prices for the same product, group and day; a price rise is a new row", async () => {
    const single = await product("single");
    const group = await env.owner.query<{ id: string }>(
      `insert into app.age_group (code, sort_order) values ($1, 1) returning id`,
      [`g_${randomUUID().slice(0, 8)}`],
    );
    const add = (from: string, until: string | null, cents: number) =>
      env.owner.query(
        `insert into app.tariff (product_id, age_group_id, price_cents, valid_from, valid_until, source, checked_on)
         values ($1, $2, $3, $4, $5, 'made-up test data', '2026-12-14')`,
        [single, group.rows[0]?.id, cents, from, until],
      );
    await add("2026-01-01", "2027-02-01", 111);
    await add("2027-02-01", null, 122);
    expect(await outcome(() => add("2026-06-01", null, 133))).toMatch(/^23P01 .*tariff_no_overlap/);
    const priceOn = async (day: string) =>
      (await env.pool("turfer_app").query<{ price_cents: number }>(
        `select price_cents from app.tariff
         where product_id = $1 and age_group_id = $2 and daterange(valid_from, valid_until) @> $3::date`,
        [single, group.rows[0]?.id, day],
      )).rows[0]?.price_cents;
    expect([await priceOn("2027-01-31"), await priceOn("2027-02-01")]).toEqual([111, 122]);
  });

  it("the app reads tariffs but cannot change one", async () => {
    const app = env.pool("turfer_app");
    expect(await outcome(() => app.query("update app.tariff set price_cents = 0"))).toMatch(/^42501 /);
    expect(await outcome(() => app.query("insert into app.product (code, kind) values ('free', 'single')"))).toMatch(/^42501 /);
  });

  it("an age group applies from a day on, so older rides keep theirs", async () => {
    const p = await env.createProfile();
    const groups = await env.owner.query<{ id: string }>(
      `insert into app.age_group (code, sort_order) values ($1, 1), ($2, 2) returning id`,
      [`young_${randomUUID().slice(0, 8)}`, `adult_${randomUUID().slice(0, 8)}`],
    );
    const choose = (group: unknown, from: string) =>
      env.as(p, (q) =>
        q(`insert into app.profile_age_group (profile_id, age_group_id, valid_from) values ($1, $2, $3)`, [p, group, from]),
      );
    await choose(groups.rows[0]?.id, "2026-01-01");
    await choose(groups.rows[1]?.id, "2026-09-01");
    const groupOn = async (day: string) =>
      (await env.as(p, (q) =>
        q(`select age_group_id as id from app.profile_age_group
           where valid_from <= $1 and deleted_at is null order by valid_from desc limit 1`, [day]),
      )).rows[0]?.id;
    expect([await groupOn("2026-08-31"), await groupOn("2026-09-01")]).toEqual([groups.rows[0]?.id, groups.rows[1]?.id]);
  });
});

describe("Turfs", () => {
  const book = (profile: string, amount: number, rideId: string, key: string) =>
    env.as(profile, (q) =>
      q(`insert into app.turf_transaction (profile_id, amount, reason, ride_id, booked_on, idempotency_key)
         values ($1, $2, 'ride', $3, '2026-12-14', $4)`, [profile, amount, rideId, key]),
    );

  it("the balance is the sum of the bookings; a correction is a new, negative booking", async () => {
    const p = await env.createProfile();
    const r = await ride(p, { metres: 9000 });
    await book(p, 4, r.id, `ride:${r.id}:1`);
    await book(p, -4, r.id, `ride:${r.id}:2`);
    expect(await outcome(() => book(p, 4, r.id, `ride:${r.id}:1`))).toMatch(/^23505 /);
    const balance = await env.as(p, (q) => q("select coalesce(sum(amount), 0)::int as turfs from app.turf_transaction"));
    expect(balance.rows[0]?.turfs).toBe(0);
  });

  it("a booking cannot point at someone else's ride", async () => {
    const p = await env.createProfile();
    const other = await env.createProfile();
    const theirs = await ride(other);
    expect(await outcome(() => book(p, 3, theirs.id, randomUUID()))).toBe("23503 reference_not_found");
  });

  it("a reward counts once", async () => {
    const p = await env.createProfile();
    const reward = await env.owner.query<{ id: string }>(
      `insert into app.reward (code, turfs, rule, name, sort_order) values ($1, 5, '{"type": "weekend_ride"}', '{"nl": "Proef"}', 99) returning id`,
      [`r_${randomUUID().slice(0, 8)}`],
    );
    const earn = () =>
      env.as(p, (q) => q(`insert into app.reward_earned (profile_id, reward_id) values ($1, $2)`, [p, reward.rows[0]?.id]));
    await earn();
    expect(await outcome(earn)).toMatch(/^23505 /);
  });

  it("a referral code is six characters without look-alikes", async () => {
    const p = await env.createProfile();
    const set = (code: string) =>
      env.as(p, (q) => q(`insert into app.referral_code (profile_id, code) values ($1, $2)`, [p, code]));
    expect(await outcome(() => set("AB0OIL"))).toMatch(/^23514 /);
    expect(await outcome(() => set("AB2CD3"))).toBe("ok");
  });
});

describe("account language", () => {
  it("is Dutch unless chosen otherwise, and only one of nl, fr, de and en", async () => {
    const auth = env.pool("turfer_auth");
    const id = randomUUID();
    await auth.query(
      `insert into auth."user" (id, name, email, "emailVerified", "profileId") values ($1, 'x', $2, false, $3)`,
      [id, `${id}@example.test`, randomUUID()],
    );
    const locale = await auth.query<{ locale: string }>(`select locale from auth."user" where id = $1`, [id]);
    expect(locale.rows[0]?.locale).toBe("nl");
    for (const ok of ["fr", "de", "en"]) {
      expect(await outcome(() => auth.query(`update auth."user" set locale = $1 where id = $2`, [ok, id]))).toBe("ok");
    }
    expect(await outcome(() => auth.query(`update auth."user" set locale = 'es' where id = $1`, [id])))
      .toMatch(/^23514 .*user_locale_check/);
  });

  it("one provider identity belongs to one account", async () => {
    const auth = env.pool("turfer_auth");
    const users: string[] = [];
    for (let i = 0; i < 2; i++) {
      const id = randomUUID();
      await auth.query(
        `insert into auth."user" (id, name, email, "emailVerified", "profileId") values ($1, 'x', $2, true, $3)`,
        [id, `${id}@example.test`, randomUUID()],
      );
      users.push(id);
    }
    const link = (user: string | undefined) =>
      auth.query(
        `insert into auth.account (id, "accountId", "providerId", "userId", "updatedAt") values ($1, 'sub-123', 'google', $2, now())`,
        [randomUUID(), user],
      );
    await link(users[0]);
    expect(await outcome(() => link(users[1]))).toMatch(/^23505 .*account_provider_identity_key/);
  });
});

describe("deleting an account", () => {
  it("removes every row of that profile in one statement, also the bookings the app may not delete", async () => {
    const p = await env.createProfile();
    const keep = await env.createProfile();
    const r = await ride(p, { metres: 4000 });
    await ride(keep);
    await env.as(p, (q) => q(`insert into app.stop (id, profile_id, name) values ($1, $2, 'My stop')`, [randomUUID(), p]));
    await env.as(p, (q) =>
      q(`insert into app.turf_transaction (profile_id, amount, reason, ride_id, booked_on, idempotency_key)
         values ($1, 2, 'ride', $2, '2026-12-14', 'k')`, [p, r.id]),
    );
    await env.as(p, (q) => q(`insert into app.referral_code (profile_id, code) values ($1, 'ZZZ234')`, [p]));

    // Rows per table that point at the profile, in any column.
    const countRows = async () =>
      (await env.owner.query<{ relname: string; n: number }>(`
        select c.relname, (xpath('/row/n/text()', query_to_xml(
          format('select count(*) as n from app.%I where %I = %L', c.relname, a.attname, $1::text), false, true, '')))[1]::text::int as n
        from pg_class c join pg_attribute a on a.attrelid = c.oid
        where c.relnamespace = 'app'::regnamespace and c.relkind = 'r' and a.atttypid = 'uuid'::regtype
          and (a.attname in ('profile_id', 'inviter_profile_id', 'invitee_profile_id') or (c.relname = 'profile' and a.attname = 'id'))`,
        [p])).rows;
    const before = await countRows();
    expect(before.length).toBeGreaterThan(15);
    expect(before.filter((row) => row.n > 0).map((row) => row.relname).sort())
      .toEqual(["profile", "referral_code", "ride", "stop", "sync_clock", "turf_transaction"]);

    // Better Auth deletes the user, with the auth role.
    await env.pool("turfer_auth").query(`delete from auth."user" where "profileId" = $1`, [p]);

    expect((await countRows()).filter((row) => row.n > 0)).toEqual([]);
    const kept = await env.as(keep, (q) => q("select count(*)::int as n from app.ride"));
    expect(kept.rows[0]?.n).toBe(1);
  });
});

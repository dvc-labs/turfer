// The test of step 2.5: as user A, ask for a row of user B and get nothing
// back, also with a query that was written wrong on purpose.
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asProfile } from "../../apps/server/src/db/postgres.ts";
import { type Env, type Row, freshDatabase, inProfile, outcome } from "./harness.ts";

// The columns the typed builder below reads.
interface Rides {
  "app.ride": { id: string; profile_id: string };
}

const insertRide = `insert into app.ride (id, profile_id, service_date, line_id, from_stop_id, to_stop_id)
  values ($1, $2, '2026-12-14', $3, $4, $5)`;

describe("row security between two users", () => {
  let env: Env;
  let a: string;
  let b: string;
  let line: string;
  let stops: [string, string, string];
  const rideA = randomUUID();
  const rideB = randomUUID();
  const privateStopB = randomUUID();

  beforeAll(async () => {
    env = await freshDatabase();
    a = await env.createProfile("a@example.test");
    b = await env.createProfile("b@example.test");
    ({ line, stops } = await env.catalogue());
    await env.as(a, (q) => q(insertRide, [rideA, a, line, stops[0], stops[1]]));
    await env.as(b, (q) => q(insertRide, [rideB, b, line, stops[1], stops[2]]));
    await env.as(b, (q) =>
      q(`insert into app.stop (id, profile_id, name) values ($1, $2, 'Stop of B')`, [privateStopB, b]),
    );
  });
  afterAll(() => env.drop());

  it("A asks for B's ride by its id and gets nothing", async () => {
    const r = await env.as(a, (q) => q("select * from app.ride where id = $1", [rideB]));
    expect(r.rows).toEqual([]);
  });

  it("A forgets the filter on the owner: only A's rides come back", async () => {
    const r = await env.as(a, (q) => q("select id from app.ride"));
    expect(r.rows.map((row) => row.id)).toEqual([rideA]);
  });

  it("A asks for B's rides on purpose, with a filter that is always true", async () => {
    const r = await env.as(a, (q) => q("select id from app.ride where profile_id = $1 or true", [b]));
    expect(r.rows.map((row) => row.id)).toEqual([rideA]);
  });

  it("the same forgotten filter through Kysely's typed builder", async () => {
    const rows = await asProfile(env.db<Rides>("turfer_app"), a, (trx) =>
      trx.selectFrom("app.ride").select(["id", "profile_id"]).execute(),
    );
    expect(rows).toEqual([{ id: rideA, profile_id: a }]);
  });

  it("a join or a count does not leak B's rides either", async () => {
    const joined = await env.as(a, (q) =>
      q(`select r.id from app.ride r join app.stop s on s.id = r.from_stop_id where s.name like 'Teststad%'`),
    );
    expect(joined.rows.map((row) => row.id)).toEqual([rideA]);
    const counted = await env.as(a, (q) => q("select count(*)::int as n from app.ride"));
    expect(counted.rows[0]?.n).toBe(1);
  });

  it("A cannot change, tombstone or take over B's ride, nor hand A's ride to B", async () => {
    const changed = await env.as(a, (q) => q("update app.ride set detour = true where id = $1", [rideB]));
    expect(changed.rowCount).toBe(0);
    const buried = await env.as(a, (q) => q("update app.ride set deleted_at = now() where id = $1", [rideB]));
    expect(buried.rowCount).toBe(0);
    const handed = await outcome(() =>
      env.as(a, (q) => q("update app.ride set profile_id = $1 where id = $2", [b, rideA])),
    );
    expect(handed).toMatch(/^42501 new row violates row-level security policy/);
    const still = await env.as(b, (q) =>
      q("select count(*)::int as n from app.ride where id = $1 and not detour and deleted_at is null", [rideB]),
    );
    expect(still.rows[0]?.n).toBe(1);
  });

  it("A cannot write a ride in B's name", async () => {
    const r = await outcome(() => env.as(a, (q) => q(insertRide, [randomUUID(), b, line, stops[0], stops[1]])));
    expect(r).toMatch(/^42501 new row violates row-level security policy/);
  });

  it("A cannot overwrite B's ride by sending B's id as a new ride", async () => {
    const r = await outcome(() =>
      env.as(a, (q) =>
        q(`${insertRide} on conflict (id) do update set service_date = '2026-12-15'`, [rideB, a, line, stops[0], stops[1]]),
      ),
    );
    expect(r).toMatch(/^42501 /);
    const still = await env.as(b, (q) => q("select service_date from app.ride where id = $1", [rideB]));
    expect(still.rows[0]?.service_date).toBe("2026-12-14");
  });

  it("A cannot point a ride at B's private stop, and learns no more than for a stop that does not exist", async () => {
    const theirs = await outcome(() => env.as(a, (q) => q(insertRide, [randomUUID(), a, line, stops[0], privateStopB])));
    expect(theirs).toBe("23503 reference_not_found");
    const missing = await outcome(() => env.as(a, (q) => q(insertRide, [randomUUID(), a, line, stops[0], randomUUID()])));
    expect(missing).toBe("23503 reference_not_found");
  });

  it("proof that this check is needed: a foreign key alone accepts B's private stop", async () => {
    const sneaky = randomUUID();
    await env.owner.query("alter table app.ride disable trigger refs");
    try {
      const r = await outcome(() => env.as(a, (q) => q(insertRide, [sneaky, a, line, stops[0], privateStopB])));
      expect(r).toBe("ok");
    } finally {
      await env.owner.query("delete from app.ride where id = $1", [sneaky]);
      await env.owner.query("alter table app.ride enable trigger refs");
    }
  });

  it("without a profile the app sees nothing: the database fails closed", async () => {
    const app = env.pool("turfer_app");
    const none = await app.query<{ n: number }>("select count(*)::int as n from app.ride");
    expect(none.rows[0]?.n).toBe(0);
    const empty = await app.query<{ n: number }>(
      "select set_config('app.profile_id', '', false), (select count(*)::int from app.ride) as n",
    );
    expect(empty.rows[0]?.n).toBe(0);
    const nonsense = await outcome(() =>
      app.query("select set_config('app.profile_id', 'nonsense', false), (select count(*) from app.ride)"),
    );
    expect(nonsense).toMatch(/^22P02 /);
  });

  it("a pooled connection does not carry A's profile into the next request", async () => {
    const one = env.pool("turfer_app", 1);
    await inProfile(one, a, (q) => q("select 1"));
    const next = await one.query<{ p: string; n: number }>(
      "select current_setting('app.profile_id', true) as p, (select count(*)::int from app.ride) as n",
    );
    expect(next.rows[0]).toEqual({ p: "", n: 0 });
  });

  it("A sees the catalogue but not B's private stop, and cannot change the catalogue", async () => {
    const seen = await env.as(a, (q) => q("select id from app.stop"));
    expect(seen.rows.map((r) => r.id).sort()).toEqual([...stops].sort());
    const changed = await env.as(a, (q) => q("update app.stop set name = 'changed' where id = $1", [stops[0]]));
    expect(changed.rowCount).toBe(0);
    const added = await outcome(() =>
      env.as(a, (q) => q(`insert into app.stop (profile_id, source, name) values (null, 'delijn', 'fake')`)),
    );
    expect(added).toMatch(/^42501 new row violates row-level security policy/);
  });

  it("A cannot read or use B's referral code directly, only through the one narrow door", async () => {
    await env.as(b, (q) => q(`insert into app.referral_code (profile_id, code) values ($1, 'B2C3D4')`, [b]));
    const read = await env.as(a, (q) => q("select * from app.referral_code"));
    expect(read.rows).toEqual([]);
    const direct = await outcome(() =>
      env.as(a, (q) => q(`insert into app.referral (inviter_profile_id, invitee_profile_id) values ($1, $2)`, [b, a])),
    );
    expect(direct).toMatch(/^42501 /);

    const redeem = (who: string, code: string) =>
      env.as(who, (q) => q("select app.redeem_referral($1) as r", [code])).then((r) => r.rows[0]?.r);
    expect(await redeem(a, "nothing")).toBe("unknown_code");
    expect(await redeem(b, "b2c3d4")).toBe("own_code");
    expect(await redeem(a, "b2c3d4")).toBe("redeemed");
    expect(await redeem(a, "b2c3d4")).toBe("already_redeemed");
    const noProfile = await env.pool("turfer_app").query<{ r: string }>("select app.redeem_referral('b2c3d4') as r");
    expect(noProfile.rows[0]?.r).toBe("no_profile");
  });

  it("A cannot book Turfs on a referral between two other people", async () => {
    const c = await env.createProfile();
    const d = await env.createProfile();
    await env.as(c, (q) => q(`insert into app.referral_code (profile_id, code) values ($1, 'C3D4E5')`, [c]));
    await env.as(d, (q) => q("select app.redeem_referral('C3D4E5')"));
    const theirs = await env.owner.query<Row>("select id from app.referral where invitee_profile_id = $1", [d]);

    const book = (referral: unknown) =>
      env.as(a, (q) =>
        q(`insert into app.turf_transaction (profile_id, amount, reason, referral_id, booked_on, idempotency_key)
           values ($1, 5, 'referral', $2, '2026-12-14', $3)`, [a, referral, randomUUID()]),
      );
    expect(await outcome(() => book(theirs.rows[0]?.id))).toBe("23503 reference_not_found");
    // A's own referral, from the test above, is fine.
    const own = await env.as(a, (q) => q("select id from app.referral"));
    expect(await outcome(() => book(own.rows[0]?.id))).toBe("ok");
  });

  it("a value in Kysely's raw sql is a parameter, never text in the query", async () => {
    const evil = `${rideB}' or '1'='1`;
    const r = await outcome(() =>
      asProfile(env.db("turfer_app"), a, (trx) => sql`select id from app.ride where id = ${evil}::uuid`.execute(trx)),
    );
    expect(r).toMatch(/^22P02 /);
  });
});

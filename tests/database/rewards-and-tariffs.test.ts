// Step 3.6 on a real Postgres and the real app: the rewards as data, with a
// name and an explanation per language; the tariffs as shared data that the
// API reads; and the age group of a Turfer, which travels with the account in
// /v1/changes. Every price and every Turfer here is made up.
import { randomUUID } from "node:crypto";
import { Reward, RewardRule, Tariffs } from "@turfer/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestClock } from "../../apps/server/src/clock.ts";
import { type IdorSetup, idorSuite } from "../http/idor.ts";
import { origin } from "./google.ts";
import { type Env, outcome } from "./harness.ts";
import { type Turfers, startTurfers } from "./turfers.ts";

let world: Turfers;
let env: Env;
const turfer = () => world.turfer();

const clock = new TestClock("2026-12-20T10:00:00Z");

beforeAll(async () => {
  world = await startTurfers(clock);
  ({ env } = world);
});

afterAll(() => world.close());

const reward = async (code: string, columns: Record<string, unknown>) => {
  const names = Object.keys(columns);
  return outcome(() =>
    env.owner.query(
      `insert into app.reward (code, rule, sort_order, ${names.join(", ")}) values ($1, '{"type":"weekend_ride"}', 99, ${names
        .map((_, at) => `$${String(at + 2)}`)
        .join(", ")})`,
      [code, ...names.map((name) => JSON.stringify(columns[name]))],
    ),
  );
};

describe("the rewards of the artefact", () => {
  it("are in the database as start content, in the order of the artefact, without Turfs yet", async () => {
    const { rows } = await env.owner.query<{ code: string; name: unknown; explanation: unknown; rule: unknown; turfs: number | null; active: boolean }>(
      "select code, name, explanation, rule, turfs, active from app.reward order by sort_order",
    );

    expect(rows.map((row) => [row.code, (row.name as { nl: string }).nl])).toEqual([
      ["first_stop", "Eerste halte"],
      ["five_rides", "Vijf ritten"],
      ["minimum_goal", "Minimumdoel"],
      ["smarter_than_singles", "Slimmer dan losse tickets"],
      ["paid_back", "Terugverdiend"],
      ["bonus_ride", "Bonusrit"],
      ["two_lines", "Twee lijnen"],
      ["double_day", "Dubbele dag"],
      ["weekend_ride", "Weekendrit"],
      ["long_ride", "Rit van 30 min"],
      ["transfer", "Overstapper"],
    ]);
    expect(rows.map((row) => RewardRule.parse(row.rule))).toEqual([
      { type: "ride_count", rides: 1 },
      { type: "ride_count", rides: 5 },
      { type: "pass_milestone", milestone: "minimum" },
      { type: "pass_milestone", milestone: "cheaper_than_single" },
      { type: "pass_milestone", milestone: "paid_back" },
      { type: "pass_milestone", milestone: "bonus" },
      { type: "distinct_lines", lines: 2 },
      { type: "rides_one_day", rides: 2 },
      { type: "weekend_ride" },
      { type: "ride_minutes", minutes: 30 },
      { type: "transfer", within_minutes: 60 },
    ]);
    // The Turfs per reward are chosen by the admin, later: none is made up.
    expect(rows.every((row) => row.turfs === null && row.active && row.explanation === null)).toBe(true);
  });

  it("need a name in Dutch, and words in no language Turfer does not speak", async () => {
    expect(await reward("probe_ok", { name: { nl: "Proef", en: "Probe" }, explanation: { nl: "Een proef." } })).toBe("ok");
    expect(await reward("probe_no_dutch", { name: { en: "Probe" } })).toMatch(/^23514 /);
    expect(await reward("probe_empty", { name: { nl: "" } })).toMatch(/^23514 /);
    expect(await reward("probe_spanish", { name: { nl: "Proef", es: "Prueba" } })).toMatch(/^23514 /);
    expect(await reward("probe_number", { name: { nl: "Proef", fr: 3 } })).toMatch(/^23514 /);
    expect(await reward("probe_list", { name: ["Proef"] })).toMatch(/^23514 /);
    expect(await reward("probe_explained", { name: { nl: "Proef" }, explanation: { fr: "Un essai." } })).toMatch(/^23514 /);
    await env.owner.query("delete from app.reward where code like 'probe_%'");
  });

  it("need a rule with a type", async () => {
    const insert = (rule: string) =>
      outcome(() => env.owner.query(`insert into app.reward (code, rule, name, sort_order) values ('probe_rule', $1, '{"nl":"Proef"}', 99)`, [rule]));

    expect(await insert('{"rides": 5}')).toMatch(/^23514 /);
    expect(await insert('"ride_count"')).toMatch(/^23514 /);
  });

  it("may be read by the app, never written", async () => {
    const t = await turfer();
    const write = await outcome(() =>
      env.as(t.profileId, (q) => q(`update app.reward set name = '{"nl":"Gewijzigd"}' where code = 'first_stop'`)),
    );

    expect(write).toMatch(/^42501 /);
  });
});

describe("GET /v1/rewards", () => {
  it("gives every active reward in its order, with its name per language, to a signed-in Turfer", async () => {
    await env.owner.query(`update app.reward set name = '{"nl":"Eerste halte","en":"First stop"}' where code = 'first_stop'`);
    await env.owner.query("update app.reward set active = false where code = 'double_day'");
    try {
      const response = await (await turfer()).call("GET", "/v1/rewards");
      const rewards = Reward.array().parse(response.json());

      expect(response.statusCode).toBe(200);
      expect(rewards.map((one) => one.code)).not.toContain("double_day");
      expect(rewards).toHaveLength(10);
      expect(rewards[0]).toMatchObject({ code: "first_stop", name: { nl: "Eerste halte", en: "First stop" }, explanation: null, rule: { type: "ride_count", rides: 1 } });
      expect(Object.keys(rewards[0] ?? {})).not.toContain("turfs");
    } finally {
      await env.owner.query(`update app.reward set name = '{"nl":"Eerste halte"}' where code = 'first_stop'`);
      await env.owner.query("update app.reward set active = true where code = 'double_day'");
    }
  });

  // A rule type that this version of Turfer does not know yet, such as one
  // the admin of a later version wrote, leaves out that one reward and never
  // breaks the list.
  it("leaves out a reward whose rule this version cannot read", async () => {
    await env.owner.query(`insert into app.reward (code, rule, name, sort_order) values ('probe_streak', '{"type": "streak", "days": 7}', '{"nl": "Reeks"}', 0)`);
    try {
      const response = await (await turfer()).call("GET", "/v1/rewards");

      expect(response.statusCode).toBe(200);
      expect(Reward.array().parse(response.json()).map((one) => one.code)).not.toContain("probe_streak");
      expect(Reward.array().parse(response.json())).toHaveLength(11);
    } finally {
      await env.owner.query("delete from app.reward where code = 'probe_streak'");
    }
  });
});

describe("GET /v1/tariffs", () => {
  it("gives the age groups, the products and their prices, the same to every Turfer, never a price of its own", async () => {
    const adult = await env.owner.query<{ id: string }>(
      "insert into app.age_group (code, min_age, max_age, sort_order) values ('probe_adult', 25, 64, 1) returning id",
    );
    const single = await env.owner.query<{ id: string }>("insert into app.product (code, kind) values ('probe_single', 'single') returning id");
    await env.owner.query("insert into app.product (code, kind, rides) values ('probe_card', 'ride_card', 10)");
    await env.owner.query(
      `insert into app.tariff (product_id, age_group_id, price_cents, valid_from, valid_until, source, checked_on)
       values ($1, $2, 123, '2026-01-01', '2027-01-01', 'made up', '2026-12-20')`,
      [single.rows[0]?.id, adult.rows[0]?.id],
    );
    try {
      const response = await (await turfer()).call("GET", "/v1/tariffs");
      const answer = Tariffs.parse(response.json());
      // Shared data: another Turfer gets the same answer.
      const other = await (await turfer()).call("GET", "/v1/tariffs");

      expect(response.statusCode).toBe(200);
      expect(other.json()).toEqual(response.json());
      expect(answer.age_groups).toContainEqual({ code: "probe_adult", min_age: 25, max_age: 64, sort_order: 1 });
      expect(answer.products).toContainEqual({ code: "probe_card", kind: "ride_card", rides: 10, period_months: null });
      expect(answer.tariffs).toContainEqual({
        product_code: "probe_single",
        age_group_code: "probe_adult",
        price_cents: 123,
        valid_from: "2026-01-01",
        valid_until: "2027-01-01",
      });
      // Where a price was found and when it was checked is for the admin.
      expect(response.body).not.toContain("made up");
    } finally {
      await env.owner.query("delete from app.tariff");
      await env.owner.query("delete from app.product where code like 'probe_%'");
      await env.owner.query("delete from app.age_group where code like 'probe_%'");
    }
  });
});

// Shared data needs no profile, but it does need a session: only a
// signed-in Turfer has a use for it, and a route without a session lets
// anyone make the database work.
describe("the rewards and the tariffs without a session", () => {
  it("answer unauthenticated, and give no reward and no price", async () => {
    const app = world.appWith();
    for (const url of ["/v1/rewards", "/v1/tariffs"]) {
      const response = await app.inject({ method: "GET", url, headers: { origin } });

      expect([url, response.statusCode, response.json<{ code: string }>().code]).toEqual([url, 401, "unauthenticated"]);
      expect(response.body).not.toContain("first_stop");
      expect(response.body).not.toContain("age_groups");
    }
  });

  it("answer unauthenticated after signing out", async () => {
    const t = await turfer();
    expect((await t.call("GET", "/v1/rewards")).statusCode).toBe(200);
    // The browser keeps its cookie: the server itself must have ended the session.
    expect((await t.app.inject({ method: "POST", url: "/v1/auth/sign-out", headers: t.headers() })).statusCode).toBe(200);

    for (const url of ["/v1/rewards", "/v1/tariffs"]) {
      const response = await t.call("GET", url);
      expect([url, response.statusCode, response.json<{ code: string }>().code]).toEqual([url, 401, "unauthenticated"]);
    }
  });
});

describe("the age group of a Turfer", () => {
  it("comes with the account in /v1/changes, and goes as a tombstone", async () => {
    const t = await turfer();
    const group = await env.owner.query<{ id: string }>(
      "insert into app.age_group (code, sort_order) values ('probe_youth', 1) returning id",
    );
    const chosen = await env.owner.query<{ id: string }>(
      "insert into app.profile_age_group (profile_id, age_group_id, valid_from) values ($1, $2, '2026-12-01') returning id",
      [t.profileId, group.rows[0]?.id],
    );
    try {
      const first = (await t.call("GET", "/v1/changes?since=0")).json<{ cursor: number; age_groups: unknown[] }>();
      expect(first.age_groups).toEqual([
        { id: chosen.rows[0]?.id, age_group_code: "probe_youth", valid_from: "2026-12-01", version: expect.any(Number) as number, deleted: false },
      ]);

      await env.owner.query("update app.profile_age_group set deleted_at = now() where id = $1", [chosen.rows[0]?.id]);
      const later = (await t.call("GET", `/v1/changes?since=${String(first.cursor)}`)).json<{ cursor: number; age_groups: unknown[] }>();
      expect(later.age_groups).toEqual([expect.objectContaining({ id: chosen.rows[0]?.id, deleted: true })]);
      // Only what changed since: asked again, nothing.
      const again = (await t.call("GET", `/v1/changes?since=${String(later.cursor)}`)).json<{ age_groups: unknown[] }>();
      expect(again.age_groups).toEqual([]);
    } finally {
      await env.owner.query("delete from app.profile_age_group");
      await env.owner.query("delete from app.age_group where code like 'probe_%'");
    }
  });

  // The list form of the IDOR test for /v1/changes, with an age group: B
  // never learns A's.
  idorSuite("listChanges", async () => {
    const a = await turfer();
    const b = await turfer();
    const group = await env.owner.query<{ id: string }>(
      `insert into app.age_group (code, sort_order) values ('probe_${randomUUID().slice(0, 8)}', 1) returning id`,
    );
    const mine = await env.owner.query<{ id: string }>(
      "insert into app.profile_age_group (profile_id, age_group_id, valid_from) values ($1, $2, '2026-12-01') returning id",
      [a.profileId, group.rows[0]?.id],
    );
    await env.owner.query("insert into app.profile_age_group (profile_id, age_group_id, valid_from) values ($1, $2, '2026-12-02')", [
      b.profileId,
      group.rows[0]?.id,
    ]);
    return {
      app: a.app,
      owner: { headers: a.headers() },
      other: { headers: b.headers() },
      request: { method: "GET", url: "/v1/changes?since=0" },
      ownerMarks: [mine.rows[0]?.id ?? "none"],
    } satisfies IdorSetup;
  });
});

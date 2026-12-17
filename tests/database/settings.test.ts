// Settings that the admin changes without a new release: one table, read with
// a typed function, and a default in the code for every key.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSettings, settingDefinitions, type SettingKey } from "../../apps/server/src/settings.ts";
import { type Env, freshDatabase, outcome } from "./harness.ts";

describe("settings in the database", () => {
  let env: Env;
  let warnings: unknown[][];
  const settings = () => createSettings(env.db("turfer_app"), { warn: (...args: unknown[]) => void warnings.push(args) });
  // As the admin will, from step 5.2: here as the owner of the database.
  const store = (key: string, value: unknown) =>
    env.owner.query(
      `insert into app.setting (key, value) values ($1, $2::jsonb)
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [key, JSON.stringify(value)],
    );

  beforeAll(async () => {
    env = await freshDatabase();
  });
  afterAll(() => env.drop());

  it("give the default from the code while the admin set nothing", async () => {
    warnings = [];
    const read = settings();

    for (const key of Object.keys(settingDefinitions) as SettingKey[]) {
      expect(await read.get(key), key).toEqual(settingDefinitions[key].default);
    }
    expect(warnings).toEqual([]);
  });

  it("give what the admin set", async () => {
    await store("rides_per_day", 12);
    await store("registration", "invite_only");

    expect(await settings().get("rides_per_day")).toBe(12);
    expect(await settings().get("registration")).toBe("invite_only");
  });

  it("fall back to the default for a value that breaks the rules, and warn without the value", async () => {
    warnings = [];
    await store("turf_window_days", "a week");

    expect(await settings().get("turf_window_days")).toBe(7);
    expect(warnings).toHaveLength(1);
    expect(JSON.stringify(warnings)).toContain("turf_window_days");
    expect(JSON.stringify(warnings)).not.toContain("a week");
  });

  it("cannot be changed by the app", async () => {
    const app = env.pool("turfer_app");

    expect(await outcome(() => app.query(`insert into app.setting (key, value) values ('rides_per_day', '99')`)))
      .toMatch(/^42501 /);
    expect(await outcome(() => app.query(`update app.setting set value = '99'`))).toMatch(/^42501 /);
    expect(await outcome(() => app.query(`delete from app.setting`))).toMatch(/^42501 /);
  });

  it("refuse a key that is not a plain name", async () => {
    expect(await outcome(() => store("Rides per day", 1))).toMatch(/^23514 /);
  });
});

// Settings the admin changes without a new release: a limit or a threshold is
// never fixed in the code. Every key has its rules and a default here; a row
// in app.setting only overrides the default.
//
// Not on this list, on purpose: everything about sign-in and recovery, the
// minimum age and the first day for rides. Those change only through a
// reviewed pull request, never behind a button an attacker would want too.
import { maxStopsPerRoute } from "@turfer/core";
import { type Kysely, sql } from "kysely";
import type { Logger } from "pino";
import { z } from "zod";

interface Definition<T extends z.ZodType> {
  schema: T;
  default: z.output<T>;
}

const define = <T extends z.ZodType>(schema: T, value: z.output<T>): Definition<T> => ({ schema, default: value });

export const settingDefinitions = {
  // Who may make an account. Closed until gate 3.
  registration: define(z.enum(["open", "invite_only", "closed"]), "closed"),
  rides_per_day: define(z.int().min(1).max(100), 10),
  turfs_from_km_per_day: define(z.int().min(0).max(1000), 50),
  // A ride earns Turfs when it is logged at most this many days after its day.
  turf_window_days: define(z.int().min(0).max(366), 7),
  // Below this many Turfers a reward shows no percentage.
  reward_percentage_min_turfers: define(z.int().min(1).max(100_000), 20),
  // How much of their own a Turfer may add. The catalogue does not count.
  own_lines: define(z.int().min(0).max(10_000), 30),
  own_stops: define(z.int().min(0).max(10_000), 300),
  own_routes: define(z.int().min(0).max(10_000), 10),
  own_segments: define(z.int().min(0).max(10_000), 300),
  stops_per_route: define(z.int().min(1).max(maxStopsPerRoute), 60),
};

export type SettingKey = keyof typeof settingDefinitions;
export type SettingValue<K extends SettingKey> = (typeof settingDefinitions)[K]["default"];

export function createSettings(db: Kysely<unknown>, log: Pick<Logger, "warn">) {
  return {
    async get<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
      const definition = settingDefinitions[key];
      const { rows } = await sql<{ value: unknown }>`select value from app.setting where key = ${key}`.execute(db);
      if (rows.length === 0) {
        return definition.default;
      }
      const parsed = definition.schema.safeParse(rows[0]?.value);
      if (parsed.success) {
        return parsed.data;
      }
      // A wrong value must not stop the app. The log names the key, not the
      // value, and the safe default holds until the admin fixes it.
      log.warn({ setting: key }, "A setting breaks its rules; using the default");
      return definition.default;
    },
  };
}

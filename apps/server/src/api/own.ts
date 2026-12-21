// What lines, stops, routes and segments of one's own share: how many an
// account may add, and that a write points only at rows that still exist.
// Every query names the profile, next to row security: rows of the catalogue
// have no owner, and are read here but never written.
import type { ErrorCode } from "@turfer/core";
import { sql } from "kysely";
import { ApiError } from "../http/errors.ts";
import { createSettings } from "../settings.ts";
import { type Api, type Trx, type Turfer, one } from "./profile.ts";

const limits = {
  own_lines: ["app.line", "line_limit_reached"],
  own_stops: ["app.stop", "stop_limit_reached"],
  own_routes: ["app.route", "route_limit_reached"],
  own_segments: ["app.segment", "segment_limit_reached"],
} as const satisfies Record<string, readonly [string, ErrorCode]>;

// A row that joins the account's own, new or back from a wipe, must leave
// room. Call it inside forWrite: two writes then cannot both see room. The
// one place that knows how much an account may add.
export async function enterOwn(api: Api, trx: Trx, turfer: Turfer, key: keyof typeof limits): Promise<void> {
  const [table, code] = limits[key];
  const limit = await createSettings(trx, api.log).get(key);
  const counted = await one(
    sql<{ n: number }>`select count(*)::int as n from ${sql.table(table)}
      where profile_id = ${turfer.profileId} and deleted_at is null`,
    trx,
  );
  if ((counted?.n ?? 0) >= limit) throw new ApiError(409, code);
}

// The database refuses a reference to a row that never existed or that is
// someone else's. A wiped row is still there, so that is checked here, with
// the same answer. Call it inside forWrite: the row cannot be wiped meanwhile.
export async function requireLive(
  trx: Trx,
  turfer: Turfer,
  table: "app.line" | "app.stop" | "app.route",
  ids: readonly string[],
  refusal: () => ApiError = () => new ApiError(400, "reference_not_found"),
): Promise<void> {
  const wanted = [...new Set(ids)];
  const live = await one(
    sql<{ n: number }>`select count(*)::int as n from ${sql.table(table)}
      where id = any(${wanted}::uuid[]) and deleted_at is null
        and (profile_id is null or profile_id = ${turfer.profileId})`,
    trx,
  );
  if (live?.n !== wanted.length) throw refusal();
}

// GET /v1/changes: everything of the profile that changed after the number a
// device saw last, wiped rows as tombstones. Each write of a profile takes
// the next number from its one clock, in the order of the commits, so a
// device that asks for everything above its number misses nothing.
import type { LineColor, WalletItem } from "@turfer/core";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import { type AnyApp, addRoute } from "../http/routes.ts";
import { type ProfileRow, meOf, profileColumns } from "./me.ts";
import { listChangesRoute } from "./openapi.ts";
import { type Api, forProfile, one } from "./profile.ts";
import { type RideRow, rideColumns, rideOf } from "./rides.ts";
import { walletColumns } from "./wallet.ts";

export function addChangesRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, api: Api): void {
  addRoute(app, listChangesRoute, ({ query, request, reply }) =>
    forProfile(api, request, reply, async (trx, turfer) => {
      // The clock first, and then only rows up to it: a write that commits in
      // between comes the next time, never not at all.
      const clock = await one(sql<{ last_version: number }>`select last_version from app.sync_clock`, trx);
      const cursor = clock?.last_version ?? 0;
      const window = sql`version > ${query.since} and version <= ${cursor}`;

      const me = await one(
        sql<ProfileRow>`select ${profileColumns} from app.profile where ${window}`,
        trx,
      );
      const rides = await sql<RideRow>`select ${rideColumns} from app.ride where ${window} order by version`.execute(trx);
      const lineColors = await sql<LineColor>`select line_id, color, version, deleted_at is not null as deleted
        from app.line_color where ${window} order by version`.execute(trx);
      const wallet = await sql<WalletItem>`select ${walletColumns} from app.wallet_item
        where product_kind = 'own' and ${window} order by version`.execute(trx);

      return {
        cursor,
        me: me ? meOf(me, turfer) : null,
        rides: await Promise.all(rides.rows.map((row) => rideOf(row, api))),
        line_colors: lineColors.rows,
        wallet: wallet.rows,
      };
    }),
  );
}

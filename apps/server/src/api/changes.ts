// GET /v1/changes: everything of the profile that changed after the number a
// device saw last, wiped rows as tombstones. Each write of a profile takes
// the next number from its one clock, in the order of the commits, so a
// device that asks for everything above its number misses nothing.
import type { Changes, Line, LineColor, ProfileAgeGroup, Route, Segment, Stop, WalletItem } from "@turfer/core";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import { type AnyApp, addRoute } from "../http/routes.ts";
import { routeColumns } from "./line-routes.ts";
import { lineColumns } from "./lines.ts";
import { type ProfileRow, meOf, profileColumns } from "./me.ts";
import { listChangesRoute } from "./openapi.ts";
import { type Api, type Trx, type Turfer, forProfile, one } from "./profile.ts";
import { type RideRow, rideColumns, rideOf } from "./rides.ts";
import { segmentColumns } from "./segments.ts";
import { stopColumns } from "./stops.ts";
import { walletColumns } from "./wallet.ts";

// Everything of the profile after the number `since`, wiped rows as
// tombstones: /v1/changes, and from 0 what the export and the import read.
export async function changesOf(api: Api, trx: Trx, turfer: Turfer, since: number): Promise<Changes> {
  // The clock first, and then only rows up to it: a write that commits in
  // between comes the next time, never not at all.
  const clock = await one(sql<{ last_version: number }>`select last_version from app.sync_clock`, trx);
  const cursor = clock?.last_version ?? 0;
  const window = sql`version > ${since} and version <= ${cursor}`;

  const me = await one(
    sql<ProfileRow>`select ${profileColumns} from app.profile where ${window}`,
    trx,
  );
  const rides = await sql<RideRow>`select ${rideColumns} from app.ride where ${window} order by version`.execute(trx);
  const lineColors = await sql<LineColor>`select line_id, color, version, deleted_at is not null as deleted
    from app.line_color where ${window} order by version`.execute(trx);
  const wallet = await sql<WalletItem>`select ${walletColumns} from app.wallet_item
    where product_kind = 'own' and ${window} order by version`.execute(trx);
  // The Turfer's own: the catalogue has no owner and no place on this clock.
  const own = sql`profile_id = ${turfer.profileId} and ${window}`;
  const lines = await sql<Line>`select ${lineColumns} from app.line where ${own} order by version`.execute(trx);
  const stops = await sql<Stop>`select ${stopColumns} from app.stop where ${own} order by version`.execute(trx);
  const routes = await sql<Route>`select ${routeColumns} from app.route where ${own} order by version`.execute(trx);
  const segments = await sql<Segment>`select ${segmentColumns} from app.segment where ${own} order by version`.execute(trx);
  // Row security keeps these to the profile's own.
  const ageGroups = await sql<ProfileAgeGroup>`select c.id, g.code as age_group_code, c.valid_from, c.version,
      c.deleted_at is not null as deleted
    from app.profile_age_group c join app.age_group g on g.id = c.age_group_id
    where c.version > ${since} and c.version <= ${cursor} order by c.version`.execute(trx);

  return {
    cursor,
    me: me ? meOf(me, turfer) : null,
    rides: await Promise.all(rides.rows.map((row) => rideOf(row, api))),
    line_colors: lineColors.rows,
    wallet: wallet.rows,
    lines: lines.rows,
    stops: stops.rows,
    routes: routes.rows,
    segments: segments.rows,
    age_groups: ageGroups.rows,
  };
}

export function addChangesRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, api: Api): void {
  addRoute(app, listChangesRoute, ({ query, request, reply }) =>
    forProfile(api, request, reply, (trx, turfer) => changesOf(api, trx, turfer, query.since)),
  );
}

// /v1/stops: the stops a Turfer adds. A stop exists once per name and
// municipality, however the name is typed, so that two lines through the same
// stop meet there and share their segments. Joining two stops that exist
// already is step 5.5.
import { type Segment, type SegmentTombstone, type Stop, type StopName, type StopWrite, sameStop } from "@turfer/core";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import { ApiError } from "../http/errors.ts";
import { type AnyApp, addRoute } from "../http/routes.ts";
import { deleteStopRoute, listStopsRoute, putStopRoute } from "./openapi.ts";
import { enterOwn } from "./own.ts";
import { type Api, type Trx, type Turfer, forProfile, forWrite, one, putVersioned, wipeVersioned } from "./profile.ts";
import { segmentColumns } from "./segments.ts";
import { segmentTombstoneOf, tombstoneOf } from "./tombstones.ts";

export const stopColumns = sql`id, name, municipality, version, deleted_at is not null as deleted`;

const find = (trx: Trx, turfer: Turfer, id: string) =>
  one(sql<Stop>`select ${stopColumns} from app.stop where id = ${id} and profile_id = ${turfer.profileId}`, trx);

const listOwn = async (trx: Trx, turfer: Turfer) =>
  (
    await sql<Stop>`select ${stopColumns} from app.stop
      where profile_id = ${turfer.profileId} and deleted_at is null order by created_at, id`.execute(trx)
  ).rows;

// Compared here and not in the database, so that the form of step 3.7 finds
// the same stop by the same rule.
async function requireFreeName(trx: Trx, turfer: Turfer, id: string, wanted: StopName) {
  const twin = (await listOwn(trx, turfer)).some((stop) => stop.id !== id && sameStop(stop, wanted));
  if (twin) throw new ApiError(409, "stop_name_taken");
}

// A stop on a route or of a ride stays: an old ride would lose its name.
async function requireUnused(trx: Trx, turfer: Turfer, id: string) {
  const used = await one(
    sql`select 1 from app.route r join app.route_stop s on s.route_id = r.id
        where r.profile_id = ${turfer.profileId} and r.deleted_at is null and s.stop_id = ${id}
      union all
      select 1 from app.ride
        where profile_id = ${turfer.profileId} and deleted_at is null and (from_stop_id = ${id} or to_stop_id = ${id})
      limit 1`,
    trx,
  );
  if (used) throw new ApiError(409, "in_use");
}

// The segments of a stop that its wipe took along: wiped in the same
// transaction, so at the same deleted_at as the stop, and only those, also
// when the same wipe is sent again. A segment wiped before, or brought back
// since, is no part of it. In the order of their versions.
async function wipedWith(trx: Trx, turfer: Turfer, stopId: string): Promise<SegmentTombstone[]> {
  const { rows } = await sql<Segment>`select ${segmentColumns} from app.segment
    where profile_id = ${turfer.profileId} and (stop_a_id = ${stopId} or stop_b_id = ${stopId})
      and deleted_at = (select deleted_at from app.stop where id = ${stopId} and profile_id = ${turfer.profileId})
    order by version`.execute(trx);
  return rows.map(segmentTombstoneOf);
}

// PUT /v1/stops/{id}, inside the transaction of forWrite: the route and the
// import (import-export.ts) write a stop the same way.
export async function writeStop(api: Api, trx: Trx, turfer: Turfer, id: string, body: StopWrite): Promise<Stop> {
  return putVersioned({
    current: await find(trx, turfer, id),
    baseVersion: body.base_version,
    same: (stop) => stop.name === body.name && stop.municipality === body.municipality,
    create: async () => {
      await requireFreeName(trx, turfer, id, body);
      await enterOwn(api, trx, turfer, "own_stops");
      // An id that is taken, by someone else or the catalogue, meets that
      // row: nothing is made.
      return one(
        sql<Stop>`insert into app.stop (id, profile_id, name, municipality)
          values (${id}, ${turfer.profileId}, ${body.name}, ${body.municipality})
          on conflict (id) do nothing
          returning ${stopColumns}`,
        trx,
      );
    },
    change: async (stop) => {
      await requireFreeName(trx, turfer, id, body);
      if (stop.deleted) await enterOwn(api, trx, turfer, "own_stops");
      return (await one(
        sql<Stop>`update app.stop set name = ${body.name}, municipality = ${body.municipality}, deleted_at = null
          where id = ${id} and profile_id = ${turfer.profileId} returning ${stopColumns}`,
        trx,
      ))!;
    },
  });
}

export function addStopRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, api: Api): void {
  addRoute(app, listStopsRoute, ({ request, reply }) => forProfile(api, request, reply, listOwn));

  addRoute(app, putStopRoute, ({ params, body, request, reply }) =>
    forWrite(api, request, reply, (trx, turfer) => writeStop(api, trx, turfer, params.id, body)),
  );

  addRoute(app, deleteStopRoute, ({ params, query, request, reply }) =>
    forWrite(api, request, reply, async (trx, turfer) => ({
      ...tombstoneOf(
        await wipeVersioned({
          current: await find(trx, turfer, params.id),
          baseVersion: query.base_version,
          wipe: async () => {
            await requireUnused(trx, turfer, params.id);
            // No route can show a segment of a stop that is gone, so it goes too.
            await sql`update app.segment set deleted_at = now()
              where profile_id = ${turfer.profileId} and deleted_at is null
                and (stop_a_id = ${params.id} or stop_b_id = ${params.id})`.execute(trx);
            return (await one(
              sql<Stop>`update app.stop set deleted_at = now()
                where id = ${params.id} and profile_id = ${turfer.profileId} returning ${stopColumns}`,
              trx,
            ))!;
          },
        }),
      ),
      segments: await wipedWith(trx, turfer, params.id),
    })),
  );
}

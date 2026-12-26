// /v1/routes: the routes a Turfer adds, each the stops of a line in order. A
// route holds no distance or duration: those belong to the segments, which
// every route through the same two stops shares (segments.ts).
import type { Route, RouteWrite } from "@turfer/core";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import { ApiError } from "../http/errors.ts";
import { type AnyApp, addRoute } from "../http/routes.ts";
import { createSettings } from "../settings.ts";
import { deleteRouteRoute, listRoutesRoute, putRouteRoute } from "./openapi.ts";
import { enterOwn, requireLive } from "./own.ts";
import { type Api, type Trx, type Turfer, forProfile, forWrite, one, putVersioned, translated, wipeVersioned } from "./profile.ts";
import { tombstoneOf } from "./tombstones.ts";

export const routeColumns = sql`id, line_id,
  array(select s.stop_id from app.route_stop s where s.route_id = route.id order by s.position) as stop_ids,
  version, deleted_at is not null as deleted`;

const find = (trx: Trx, turfer: Turfer, id: string) =>
  one(sql<Route>`select ${routeColumns} from app.route where id = ${id} and profile_id = ${turfer.profileId}`, trx);

const sameRoute = (route: Route, body: RouteWrite) =>
  route.line_id === body.line_id && route.stop_ids.join() === body.stop_ids.join();

async function check(api: Api, trx: Trx, turfer: Turfer, body: RouteWrite) {
  const longest = await createSettings(trx, api.log).get("stops_per_route");
  if (body.stop_ids.length > longest) throw new ApiError(409, "route_too_long");
  await requireLive(trx, turfer, "app.line", [body.line_id]);
  await requireLive(trx, turfer, "app.stop", body.stop_ids);
}

// The stops are replaced as a whole. They have no version: the route has, and
// every write of its stops writes the route first.
async function writeStops(trx: Trx, turfer: Turfer, id: string, stopIds: readonly string[]) {
  await sql`delete from app.route_stop where route_id = ${id} and profile_id = ${turfer.profileId}`.execute(trx);
  await sql`insert into app.route_stop (route_id, position, profile_id, stop_id)
    select ${id}, t.nth - 1, ${turfer.profileId}, t.stop_id
    from unnest(${stopIds}::uuid[]) with ordinality as t (stop_id, nth)`.execute(trx);
}

// Every stop named is on the route. A ride that takes a route rides between
// two of its stops; a route without them would make every sum of its
// segments wrong. Call it inside forWrite: the route cannot change meanwhile.
export async function requireOnRoute(trx: Trx, turfer: Turfer, routeId: string, stopIds: readonly string[]): Promise<void> {
  const wanted = [...new Set(stopIds)];
  const on = await one(
    sql<{ n: number }>`select count(distinct stop_id)::int as n from app.route_stop
      where route_id = ${routeId} and stop_id = any(${wanted}::uuid[])
        and (profile_id is null or profile_id = ${turfer.profileId})`,
    trx,
  );
  if (on?.n !== wanted.length) throw new ApiError(400, "reference_not_found");
}

// The database holds a ride to a route on its own line, also a wiped ride.
async function requireNoRide(trx: Trx, turfer: Turfer, id: string) {
  const ride = await one(sql`select 1 from app.ride where profile_id = ${turfer.profileId} and route_id = ${id} limit 1`, trx);
  if (ride) throw new ApiError(409, "in_use");
}

// PUT /v1/routes/{id}, inside the transaction of forWrite: the route and the
// import (import-export.ts) write a route the same way.
export function writeRoute(api: Api, trx: Trx, turfer: Turfer, id: string, body: RouteWrite): Promise<Route> {
  return translated(
    async () =>
      putVersioned({
        current: await find(trx, turfer, id),
        baseVersion: body.base_version,
        same: (route) => sameRoute(route, body),
        create: async () => {
          await check(api, trx, turfer, body);
          await enterOwn(api, trx, turfer, "own_routes");
          // An id that is taken, by someone else or the catalogue, meets
          // that row: nothing is made.
          const made = await one(
            sql`insert into app.route (id, profile_id, line_id) values (${id}, ${turfer.profileId}, ${body.line_id})
              on conflict (id) do nothing returning id`,
            trx,
          );
          if (!made) return undefined;
          await writeStops(trx, turfer, id, body.stop_ids);
          return find(trx, turfer, id);
        },
        change: async (route) => {
          await check(api, trx, turfer, body);
          if (route.line_id !== body.line_id) await requireNoRide(trx, turfer, id);
          if (route.deleted) await enterOwn(api, trx, turfer, "own_routes");
          await sql`update app.route set line_id = ${body.line_id}, deleted_at = null
            where id = ${id} and profile_id = ${turfer.profileId}`.execute(trx);
          await writeStops(trx, turfer, id, body.stop_ids);
          return (await find(trx, turfer, id))!;
        },
      }),
    { reference: [400, "reference_not_found"] },
  );
}

export function addLineRouteRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, api: Api): void {
  addRoute(app, listRoutesRoute, ({ request, reply }) =>
    forProfile(api, request, reply, async (trx, turfer) => {
      const { rows } = await sql<Route>`select ${routeColumns} from app.route
        where profile_id = ${turfer.profileId} and deleted_at is null order by created_at, id`.execute(trx);
      return rows;
    }),
  );

  addRoute(app, putRouteRoute, ({ params, body, request, reply }) =>
    forWrite(api, request, reply, (trx, turfer) => writeRoute(api, trx, turfer, params.id, body)),
  );

  // Rides keep the route they took: they point at their own stops as well.
  addRoute(app, deleteRouteRoute, ({ params, query, request, reply }) =>
    forWrite(api, request, reply, async (trx, turfer) =>
      tombstoneOf(
        await wipeVersioned({
          current: await find(trx, turfer, params.id),
          baseVersion: query.base_version,
          wipe: async () =>
            (await one(
              sql<Route>`update app.route set deleted_at = now()
                where id = ${params.id} and profile_id = ${turfer.profileId} returning ${routeColumns}`,
              trx,
            ))!,
        }),
      ),
    ),
  );
}

// /v1/lines: the lines a Turfer adds. A line that a route or a ride still
// uses cannot be wiped: an old ride would lose its number.
import type { Line, LineWrite } from "@turfer/core";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import { ApiError } from "../http/errors.ts";
import { type AnyApp, addRoute } from "../http/routes.ts";
import { deleteLineRoute, listLinesRoute, putLineRoute } from "./openapi.ts";
import { enterOwn } from "./own.ts";
import { type Api, type Trx, type Turfer, forProfile, forWrite, one, putVersioned, wipeVersioned } from "./profile.ts";
import { tombstoneOf } from "./tombstones.ts";

export const lineColumns = sql`id, public_number, mode, version, deleted_at is not null as deleted`;

const find = (trx: Trx, turfer: Turfer, id: string) =>
  one(sql<Line>`select ${lineColumns} from app.line where id = ${id} and profile_id = ${turfer.profileId}`, trx);

async function requireUnused(trx: Trx, turfer: Turfer, id: string) {
  const used = await one(
    sql`select 1 from app.route where profile_id = ${turfer.profileId} and line_id = ${id} and deleted_at is null
      union all
      select 1 from app.ride where profile_id = ${turfer.profileId} and line_id = ${id} and deleted_at is null
      limit 1`,
    trx,
  );
  if (used) throw new ApiError(409, "in_use");
}

// PUT /v1/lines/{id}, inside the transaction of forWrite: the route and the
// import (import-export.ts) write a line the same way.
export async function writeLine(api: Api, trx: Trx, turfer: Turfer, id: string, body: LineWrite): Promise<Line> {
  return putVersioned({
    current: await find(trx, turfer, id),
    baseVersion: body.base_version,
    same: (line) => line.public_number === body.public_number && line.mode === body.mode,
    create: async () => {
      await enterOwn(api, trx, turfer, "own_lines");
      // An id that is taken, by someone else or the catalogue, meets that
      // row: nothing is made.
      return one(
        sql<Line>`insert into app.line (id, profile_id, public_number, mode)
          values (${id}, ${turfer.profileId}, ${body.public_number}, ${body.mode})
          on conflict (id) do nothing
          returning ${lineColumns}`,
        trx,
      );
    },
    change: async (line) => {
      if (line.deleted) await enterOwn(api, trx, turfer, "own_lines");
      return (await one(
        sql<Line>`update app.line set public_number = ${body.public_number}, mode = ${body.mode}, deleted_at = null
          where id = ${id} and profile_id = ${turfer.profileId} returning ${lineColumns}`,
        trx,
      ))!;
    },
  });
}

export function addLineRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, api: Api): void {
  addRoute(app, listLinesRoute, ({ request, reply }) =>
    forProfile(api, request, reply, async (trx, turfer) => {
      const { rows } = await sql<Line>`select ${lineColumns} from app.line
        where profile_id = ${turfer.profileId} and deleted_at is null order by created_at, id`.execute(trx);
      return rows;
    }),
  );

  addRoute(app, putLineRoute, ({ params, body, request, reply }) =>
    forWrite(api, request, reply, (trx, turfer) => writeLine(api, trx, turfer, params.id, body)),
  );

  addRoute(app, deleteLineRoute, ({ params, query, request, reply }) =>
    forWrite(api, request, reply, async (trx, turfer) =>
      tombstoneOf(
        await wipeVersioned({
          current: await find(trx, turfer, params.id),
          baseVersion: query.base_version,
          wipe: async () => {
            await requireUnused(trx, turfer, params.id);
            return (await one(
              sql<Line>`update app.line set deleted_at = now()
                where id = ${params.id} and profile_id = ${turfer.profileId} returning ${lineColumns}`,
              trx,
            ))!;
          },
        }),
      ),
    ),
  );
}

// /v1/line-colors: the colour a Turfer gives a line. Addressed by the line,
// and kept as one row per line and account, also after a wipe: a change or a
// colour that comes back is written on that row (step 2.5), so two devices
// can never make two colours for one line.
import { randomUUID } from "node:crypto";
import type { LineColor, LineColorWrite } from "@turfer/core";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import { type AnyApp, addRoute } from "../http/routes.ts";
import { deleteLineColorRoute, listLineColorsRoute, putLineColorRoute } from "./openapi.ts";
import { type Api, type Trx, type Turfer, forProfile, forWrite, one, putVersioned, translated, wipeVersioned } from "./profile.ts";
import { colourTombstoneOf } from "./tombstones.ts";

const columns = sql`line_id, color, version, deleted_at is not null as deleted`;

const find = (trx: Trx, lineId: string) =>
  one(sql<LineColor>`select ${columns} from app.line_color where line_id = ${lineId}`, trx);

// The line is in the address: a line that does not exist, or that is another
// Turfer's own, is not found. Two devices that make the first colour of a
// line at the same moment: the second hears of a conflict.
const codes = {
  reference: [404, "not_found"],
  unique: { line_color_profile_id_line_id_key: [409, "version_conflict"] },
} as const;

// PUT /v1/line-colors/{line_id}, inside the transaction of forWrite: the
// route and the import (import-export.ts) write a colour the same way.
export function writeLineColor(trx: Trx, turfer: Turfer, lineId: string, body: LineColorWrite): Promise<LineColor> {
  return translated(
    async () =>
      putVersioned({
        current: await find(trx, lineId),
        baseVersion: body.base_version,
        same: (color) => color.color === body.color,
        create: () =>
          one(
            sql<LineColor>`insert into app.line_color (id, profile_id, line_id, color)
              values (${randomUUID()}, ${turfer.profileId}, ${lineId}, ${body.color})
              returning ${columns}`,
            trx,
          ),
        change: async () =>
          (await one(
            sql<LineColor>`update app.line_color set color = ${body.color}, deleted_at = null
              where line_id = ${lineId} returning ${columns}`,
            trx,
          ))!,
      }),
    codes,
  );
}

export function addLineColorRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, api: Api): void {
  addRoute(app, listLineColorsRoute, ({ request, reply }) =>
    forProfile(api, request, reply, async (trx) => {
      const { rows } = await sql<LineColor>`select ${columns} from app.line_color
        where deleted_at is null order by created_at, id`.execute(trx);
      return rows;
    }),
  );

  addRoute(app, putLineColorRoute, ({ params, body, request, reply }) =>
    forWrite(api, request, reply, (trx, turfer) => writeLineColor(trx, turfer, params.line_id, body)),
  );

  addRoute(app, deleteLineColorRoute, ({ params, query, request, reply }) =>
    forWrite(api, request, reply, async (trx) =>
      colourTombstoneOf(
        await wipeVersioned({
          current: await find(trx, params.line_id),
          baseVersion: query.base_version,
          wipe: async () =>
            (await one(
              sql<LineColor>`update app.line_color set deleted_at = now()
                where line_id = ${params.line_id} returning ${columns}`,
              trx,
            ))!,
        }),
      ),
    ),
  );
}

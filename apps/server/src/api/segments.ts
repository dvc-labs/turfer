// /v1/segments: the distance and the duration between two neighbouring stops.
// Addressed by the two stops, in either order, and kept as one row per pair
// and account, also after a wipe: two lines, two directions or two devices
// can never make two segments of one pair.
import { type Segment, type SegmentWrite, stopPair } from "@turfer/core";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import { ApiError } from "../http/errors.ts";
import { type AnyApp, addRoute } from "../http/routes.ts";
import { deleteSegmentRoute, listSegmentsRoute, putSegmentRoute } from "./openapi.ts";
import { enterOwn, requireLive } from "./own.ts";
import { type Api, type Trx, type Turfer, forProfile, forWrite, one, putVersioned, wipeVersioned } from "./profile.ts";
import { segmentTombstoneOf } from "./tombstones.ts";

export const segmentColumns = sql`stop_a_id, stop_b_id, distance_m, duration_s, version, deleted_at is not null as deleted`;

const ofPair = (turfer: Turfer, [a, b]: [string, string]) =>
  sql`profile_id = ${turfer.profileId} and stop_a_id = ${a} and stop_b_id = ${b}`;

const find = (trx: Trx, turfer: Turfer, pair: [string, string]) =>
  one(sql<Segment>`select ${segmentColumns} from app.segment where ${ofPair(turfer, pair)}`, trx);

// PUT /v1/segments/{stop_id}/{other_stop_id}, inside the transaction of
// forWrite: the route and the import (import-export.ts) write a segment the
// same way.
export async function writeSegment(api: Api, trx: Trx, turfer: Turfer, stopId: string, otherStopId: string, body: SegmentWrite): Promise<Segment> {
  const pair = stopPair(stopId, otherStopId);
  // The stops are in the address: one that is gone, or that is another
  // Turfer's own, is not found.
  await requireLive(trx, turfer, "app.stop", pair, () => new ApiError(404, "not_found"));
  return putVersioned({
    current: await find(trx, turfer, pair),
    baseVersion: body.base_version,
    same: (segment) => segment.distance_m === body.distance_m && segment.duration_s === body.duration_s,
    create: async () => {
      await enterOwn(api, trx, turfer, "own_segments");
      return one(
        sql<Segment>`insert into app.segment (profile_id, stop_a_id, stop_b_id, distance_m, duration_s)
          values (${turfer.profileId}, ${pair[0]}, ${pair[1]}, ${body.distance_m}, ${body.duration_s})
          returning ${segmentColumns}`,
        trx,
      );
    },
    change: async (segment) => {
      if (segment.deleted) await enterOwn(api, trx, turfer, "own_segments");
      return (await one(
        sql<Segment>`update app.segment set distance_m = ${body.distance_m}, duration_s = ${body.duration_s}, deleted_at = null
          where ${ofPair(turfer, pair)} returning ${segmentColumns}`,
        trx,
      ))!;
    },
  });
}

export function addSegmentRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, api: Api): void {
  addRoute(app, listSegmentsRoute, ({ request, reply }) =>
    forProfile(api, request, reply, async (trx, turfer) => {
      const { rows } = await sql<Segment>`select ${segmentColumns} from app.segment
        where profile_id = ${turfer.profileId} and deleted_at is null order by created_at, id`.execute(trx);
      return rows;
    }),
  );

  addRoute(app, putSegmentRoute, ({ params, body, request, reply }) =>
    forWrite(api, request, reply, (trx, turfer) => writeSegment(api, trx, turfer, params.stop_id, params.other_stop_id, body)),
  );

  addRoute(app, deleteSegmentRoute, ({ params, query, request, reply }) =>
    forWrite(api, request, reply, async (trx, turfer) => {
      const pair = stopPair(params.stop_id, params.other_stop_id);
      return segmentTombstoneOf(
        await wipeVersioned({
          current: await find(trx, turfer, pair),
          baseVersion: query.base_version,
          wipe: async () =>
            (await one(
              sql<Segment>`update app.segment set deleted_at = now() where ${ofPair(turfer, pair)} returning ${segmentColumns}`,
              trx,
            ))!,
        }),
      );
    }),
  );
}

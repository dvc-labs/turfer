// /v1/rides: the rides of the signed-in Turfer, listed per period, written
// and wiped. Each rule for rides has a code of its own:
// - ride_before_first_day: before 1 December 2026, refused by the shared
//   schema already, and by the database as well;
// - ride_in_future: later than today in Brussels, by the clock;
// - ride_departure_taken: a second ride of the account that leaves at the
//   same time on the same day, refused by a unique index;
// - ride_day_full: more rides on a day than the setting rides_per_day allows.
import { type Ride, type RideWrite, sameRide } from "@turfer/core";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import { brusselsDay } from "../clock.ts";
import { ApiError } from "../http/errors.ts";
import { type AnyApp, addRoute } from "../http/routes.ts";
import { createSettings } from "../settings.ts";
import { requireOnRoute } from "./line-routes.ts";
import { deleteRideRoute, listRidesRoute, putRideRoute } from "./openapi.ts";
import { requireLive } from "./own.ts";
import { type Api, type Trx, type Turfer, forProfile, forWrite, one, putVersioned, translated, wipeVersioned } from "./profile.ts";
import { tombstoneOf, touchWipedPasses } from "./tombstones.ts";

export interface RideRow {
  id: string;
  service_date: string;
  line_id: string;
  route_id: string | null;
  from_stop_id: string;
  to_stop_id: string;
  planned_departure: string | null;
  planned_arrival: string | null;
  departure_delay_min: number | null;
  arrival_delay_min: number | null;
  distance_m: number | null;
  distance_source: Ride["distance_source"];
  detour: boolean;
  vehicle_number: string | null;
  wallet_item_id: string | null;
  note: string | null;
  version: number;
  deleted: boolean;
}

export const rideColumns = sql`id, service_date, line_id, route_id, from_stop_id, to_stop_id, planned_departure,
  planned_arrival, departure_delay_min, arrival_delay_min, distance_m, distance_source, detour, vehicle_number,
  wallet_item_id, note, version, deleted_at is not null as deleted`;

// Postgres gives a time(0) column as 07:42:00; a ride's time is 07:42.
const clockTime = (value: string | null) => value?.slice(0, 5) ?? null;

// The key version a stored note names ($ba$<version>$...), never the note.
const keyVersionOf = (stored: string) => {
  const version = /^\$ba\$(\d{1,6})\$/.exec(stored)?.[1];
  return version === undefined ? null : Number(version);
};

// A note the server cannot open (its key version left NOTE_KEYS, or another
// environment sealed it) leaves the ride without a note, never the whole
// answer without rides. The log names the ride and the key version only.
async function openNote(row: RideRow, api: Api): Promise<Pick<Ride, "note" | "note_unreadable">> {
  if (row.note === null) return { note: null, note_unreadable: false };
  try {
    return { note: await api.notes.open(row.note), note_unreadable: false };
  } catch {
    api.log.warn({ ride: row.id, note_key_version: keyVersionOf(row.note) }, "note_unreadable: NOTE_KEYS cannot open this note");
    return { note: null, note_unreadable: true };
  }
}

export async function rideOf(row: RideRow, api: Api): Promise<Ride> {
  return {
    ...row,
    planned_departure: clockTime(row.planned_departure),
    planned_arrival: clockTime(row.planned_arrival),
    ...(await openNote(row, api)),
  };
}

const codes = {
  reference: [400, "reference_not_found"],
  unique: { ride_departure_key: [409, "ride_departure_taken"] },
  check: { ride_first_day_check: [400, "ride_before_first_day"] },
} as const;

// A ride that comes onto a day, new or moved there, must leave room on it.
async function enterDay(api: Api, trx: Trx, day: string, except: string) {
  const limit = await createSettings(trx, api.log).get("rides_per_day");
  const counted = await one(
    sql<{ n: number }>`select count(*)::int as n from app.ride
      where service_date = ${day} and deleted_at is null and id <> ${except}`,
    trx,
  );
  if ((counted?.n ?? 0) >= limit) throw new ApiError(409, "ride_day_full");
}

// A ride points only at a line and stops that still exist. The route is
// different: it can be wiped under a ride, or lose a stop, and a ride that
// took it keeps it. A route that is new to the ride must still exist and
// have both its stops: the ride rode between two stops of its route.
async function checkPlaces(trx: Trx, turfer: Turfer, body: RideWrite, current?: Ride) {
  await requireLive(trx, turfer, "app.line", [body.line_id]);
  await requireLive(trx, turfer, "app.stop", [body.from_stop_id, body.to_stop_id]);
  if (body.route_id !== null && body.route_id !== current?.route_id) {
    await requireLive(trx, turfer, "app.route", [body.route_id]);
    await requireOnRoute(trx, turfer, body.route_id, [body.from_stop_id, body.to_stop_id]);
  }
}

// PUT /v1/rides/{id}, inside the transaction of forWrite: the route and the
// import (import-export.ts) write a ride the same way.
export function writeRide(api: Api, trx: Trx, turfer: Turfer, id: string, body: RideWrite): Promise<Ride> {
  return translated(async () => {
    if (body.service_date > brusselsDay(api.clock)) throw new ApiError(400, "ride_in_future");
    const row = await one(sql<RideRow>`select ${rideColumns} from app.ride where id = ${id}`, trx);
    const current = row && (await rideOf(row, api));
    // Only the server says a distance came from the catalogue (step 5.1).
    const source = body.distance_m === null ? null : "manual";
    // A write without a note keeps a note the server cannot open, so that
    // the right key still finds it; a new note replaces it.
    const kept = current?.note_unreadable ? row!.note : null;
    const note = body.note === null ? kept : await api.notes.seal(body.note);
    const values = sql`${body.service_date}, ${body.line_id}, ${body.route_id}, ${body.from_stop_id}, ${body.to_stop_id},
      ${body.planned_departure}, ${body.planned_arrival}, ${body.departure_delay_min}, ${body.arrival_delay_min},
      ${body.distance_m}, ${source}, ${body.detour}, ${body.vehicle_number}, ${body.wallet_item_id}, ${note}`;
    const saved = (made: RideRow | undefined) => (made ? rideOf(made, api) : Promise.resolve(undefined));

    return putVersioned({
      current,
      baseVersion: body.base_version,
      same: (ride) => sameRide(ride, body),
      create: async () => {
        await checkPlaces(trx, turfer, body);
        await enterDay(api, trx, body.service_date, id);
        // An id that is someone else's meets their row: nothing is made.
        const made = await one(
          sql<RideRow>`insert into app.ride (profile_id, id, service_date, line_id, route_id, from_stop_id,
            to_stop_id, planned_departure, planned_arrival, departure_delay_min, arrival_delay_min, distance_m,
            distance_source, detour, vehicle_number, wallet_item_id, note)
            values (${turfer.profileId}, ${id}, ${values})
            on conflict (id) do nothing
            returning ${rideColumns}`,
          trx,
        );
        if (made) await touchWipedPasses(trx, [body.wallet_item_id]);
        return saved(made);
      },
      change: async (ride) => {
        await checkPlaces(trx, turfer, body, ride);
        if (ride.deleted || ride.service_date !== body.service_date) {
          await enterDay(api, trx, body.service_date, id);
        }
        const changed = await one(
          sql<RideRow>`update app.ride set (service_date, line_id, route_id, from_stop_id, to_stop_id,
            planned_departure, planned_arrival, departure_delay_min, arrival_delay_min, distance_m,
            distance_source, detour, vehicle_number, wallet_item_id, note, deleted_at) = (${values}, null)
            where id = ${id}
            returning ${rideColumns}`,
          trx,
        );
        await touchWipedPasses(trx, [ride.wallet_item_id, body.wallet_item_id]);
        return rideOf(changed!, api);
      },
    });
  }, codes);
}

export function addRideRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, api: Api): void {
  addRoute(app, listRidesRoute, ({ query, request, reply }) =>
    forProfile(api, request, reply, async (trx) => {
      const { rows } = await sql<RideRow>`select ${rideColumns} from app.ride
        where service_date between ${query.from} and ${query.to} and deleted_at is null
        order by service_date, planned_departure nulls last, created_at, id`.execute(trx);
      return Promise.all(rows.map((row) => rideOf(row, api)));
    }),
  );

  addRoute(app, putRideRoute, ({ params, body, request, reply }) =>
    forWrite(api, request, reply, (trx, turfer) => writeRide(api, trx, turfer, params.id, body)),
  );

  // A wiped ride keeps nothing a Turfer wrote in it: the note and the number
  // of the vehicle go for good. What the database needs to keep its rules
  // (the day, the line, the stops, the route a ride took) stays, but no
  // device gets it again: the answer is the tombstone. Undo writes the ride
  // from the row the device had.
  addRoute(app, deleteRideRoute, ({ params, query, request, reply }) =>
    forWrite(api, request, reply, async (trx) => {
      const row = await one(sql<RideRow>`select ${rideColumns} from app.ride where id = ${params.id}`, trx);
      const wiped = await wipeVersioned({
        current: row && (await rideOf(row, api)),
        baseVersion: query.base_version,
        wipe: async () => {
          const done = await one(
            sql<RideRow>`update app.ride set deleted_at = now(), note = null, vehicle_number = null
              where id = ${params.id} returning ${rideColumns}`,
            trx,
          );
          await touchWipedPasses(trx, [done!.wallet_item_id]);
          return rideOf(done!, api);
        },
      });
      return tombstoneOf(wiped);
    }),
  );
}

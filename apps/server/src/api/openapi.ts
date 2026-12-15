// The OpenAPI skeleton for /v1, built in memory from the same zod schemas that
// will validate requests. It is never written to a file: the description
// belongs in turfer-ops, not in this public repository. The routes below are
// the first contract; the steps that build them fill in the rest.
import { z } from "zod";

// Errors are codes, never sentences: web and app translate them.
export const errorCodes = [
  "unauthenticated",
  "validation_failed",
  "not_found",
  "reference_not_found",
  "version_conflict",
] as const;
const ApiError = z.object({ code: z.enum(errorCodes) });

const Uuid = z.uuid();
// A ride's day and times are as on the clock in Brussels: 2026-12-14 and
// 07:42. Nothing to convert, so nothing can shift.
const ClockTime = z.iso.time({ precision: -1 });
const Day = z.iso.date();

const Me = z.object({
  locale: z.enum(["nl", "fr", "de", "en"]),
  theme: z.enum(["system", "light", "dark"]),
  share_dashboard: z.boolean(),
});

const Ride = z.object({
  id: Uuid,
  service_date: Day,
  line_id: Uuid,
  route_id: Uuid.nullable(),
  from_stop_id: Uuid,
  to_stop_id: Uuid,
  planned_departure: ClockTime.nullable(),
  planned_arrival: ClockTime.nullable(),
  departure_delay_min: z.int().min(-1440).max(1440).nullable(),
  arrival_delay_min: z.int().min(-1440).max(1440).nullable(),
  distance_m: z.int().positive().nullable(),
  detour: z.boolean(),
  wallet_item_id: Uuid.nullable(),
  note: z.string().max(2000).nullable(),
  version: z.int(),
  deleted: z.boolean(),
});

// A write names the version it builds on: 0 for a new ride. A device with an
// older version gets version_conflict and never overwrites a newer ride.
const RideWrite = Ride.omit({ id: true, version: true, deleted: true }).extend({ base_version: z.int().min(0) });

const Changes = z.object({ cursor: z.int(), rides: z.array(Ride) });

interface Route {
  method: "get" | "put" | "delete";
  path: `/v1/${string}`;
  operationId: string;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  response: z.ZodType;
}

export const routes: Route[] = [
  { method: "get", path: "/v1/me", operationId: "getMe", response: Me },
  {
    method: "get",
    path: "/v1/rides",
    operationId: "listRides",
    query: z.object({ from: Day, to: Day }),
    response: z.array(Ride),
  },
  {
    method: "put",
    path: "/v1/rides/{id}",
    operationId: "putRide",
    params: z.object({ id: Uuid }),
    body: RideWrite,
    response: Ride,
  },
  {
    method: "delete",
    path: "/v1/rides/{id}",
    operationId: "deleteRide",
    params: z.object({ id: Uuid }),
    query: z.object({ base_version: z.coerce.number().int().min(1) }),
    response: Ride,
  },
  {
    method: "get",
    path: "/v1/changes",
    operationId: "listChanges",
    query: z.object({ since: z.coerce.number().int().min(0) }),
    response: Changes,
  },
];

// zod marks each schema with the address of its JSON Schema dialect. Inside an
// OpenAPI 3.1 document that dialect is the default, so the mark goes.
function schemaOf(schema: z.ZodType, io: "input" | "output" = "output") {
  const json: Record<string, unknown> = { ...z.toJSONSchema(schema, { io, unrepresentable: "any" }) };
  delete json["$schema"];
  return json;
}

function parameters(where: "path" | "query", shape: z.ZodObject | undefined) {
  if (!shape) return [];
  return Object.entries(shape.shape as Record<string, z.ZodType>).map(([name, schema]) => ({
    name,
    in: where,
    required: where === "path" || !schema.safeParse(undefined).success,
    schema: schemaOf(schema, "input"),
  }));
}

export function buildOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes) {
    const error = { content: { "application/json": { schema: schemaOf(ApiError) } } };
    paths[r.path] ??= {};
    paths[r.path]![r.method] = {
      operationId: r.operationId,
      parameters: [...parameters("path", r.params), ...parameters("query", r.query)],
      ...(r.body ? { requestBody: { required: true, content: { "application/json": { schema: schemaOf(r.body, "input") } } } } : {}),
      responses: {
        "200": { description: "OK", content: { "application/json": { schema: schemaOf(r.response) } } },
        "400": { description: "Error code", ...error },
        "401": { description: "Error code", ...error },
        "404": { description: "Error code", ...error },
        "409": { description: "Error code", ...error },
      },
    };
  }
  // No servers: addresses come from the environment and stay out of the description.
  return { openapi: "3.1.0", info: { title: "Turfer API", version: "0.1.0" }, paths };
}

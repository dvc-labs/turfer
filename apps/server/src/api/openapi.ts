// The OpenAPI description of /v1, built in memory from the same zod schemas
// that validate requests: the app adds each route below with addRoute. It is
// never written to a file: the description belongs in turfer-ops, not in this
// public repository.
import {
  ApiErrorBody,
  Changes,
  Day,
  Line,
  LineColor,
  LineColorTombstone,
  LineColorWrite,
  LineWrite,
  Me,
  MeWrite,
  Ride,
  RideWrite,
  Route,
  RouteWrite,
  Segment,
  SegmentTombstone,
  StopWipe,
  SegmentWrite,
  SessionState,
  Stop,
  StopWrite,
  Tombstone,
  Uuid,
  WalletItem,
  WalletItemWrite,
  Reward,
  Tariffs,
  ExportFile,
  ImportPreview,
  ImportPreviewRequest,
  ImportRequest,
  ImportResult,
  maxVersion,
} from "@turfer/core";
import { z } from "zod";
import { sessionCookie } from "../auth/auth.ts";
import { takesLargeBodies } from "../http/limits.ts";
import type { RouteSpec } from "../http/routes.ts";

export const sessionRoute = {
  method: "get",
  path: "/v1/session",
  // Not getSession: that is the name of an endpoint of Better Auth, which
  // stays closed (tests/http/auth-endpoints.ts).
  operationId: "getSignedIn",
  // Answers only for the cookie it gets, and names no account.
  access: "public",
  response: SessionState,
} as const satisfies RouteSpec;

// A wipe names the version it builds on, as every write does.
const wipe = z.object({ base_version: z.coerce.number().int().min(1).max(maxVersion) });
const byId = z.object({ id: Uuid });

export const getMeRoute = { method: "get", path: "/v1/me", operationId: "getMe", access: "profile", response: Me } as const satisfies RouteSpec;

export const putMeRoute = {
  method: "put",
  path: "/v1/me",
  operationId: "putMe",
  access: "profile",
  body: MeWrite,
  response: Me,
} as const satisfies RouteSpec;

export const listRidesRoute = {
  method: "get",
  path: "/v1/rides",
  operationId: "listRides",
  access: "profile",
  query: z.object({ from: Day, to: Day }).refine((period) => period.to >= period.from, { path: ["to"] }),
  response: z.array(Ride),
} as const satisfies RouteSpec;

export const putRideRoute = {
  method: "put",
  path: "/v1/rides/{id}",
  operationId: "putRide",
  access: "profile",
  params: byId,
  body: RideWrite,
  response: Ride,
} as const satisfies RouteSpec;

export const deleteRideRoute = {
  method: "delete",
  path: "/v1/rides/{id}",
  operationId: "deleteRide",
  access: "profile",
  params: byId,
  query: wipe,
  response: Tombstone,
} as const satisfies RouteSpec;

export const listChangesRoute = {
  method: "get",
  path: "/v1/changes",
  operationId: "listChanges",
  access: "profile",
  query: z.object({ since: z.coerce.number().int().min(0).max(maxVersion) }),
  response: Changes,
} as const satisfies RouteSpec;

// A line colour is addressed by its line: one colour per line and account.
const byLine = z.object({ line_id: Uuid });

export const listLineColorsRoute = {
  method: "get",
  path: "/v1/line-colors",
  operationId: "listLineColors",
  access: "profile",
  response: z.array(LineColor),
} as const satisfies RouteSpec;

export const putLineColorRoute = {
  method: "put",
  path: "/v1/line-colors/{line_id}",
  operationId: "putLineColor",
  access: "profile",
  params: byLine,
  body: LineColorWrite,
  response: LineColor,
} as const satisfies RouteSpec;

export const deleteLineColorRoute = {
  method: "delete",
  path: "/v1/line-colors/{line_id}",
  operationId: "deleteLineColor",
  access: "profile",
  params: byLine,
  query: wipe,
  response: LineColorTombstone,
} as const satisfies RouteSpec;

export const listWalletRoute = {
  method: "get",
  path: "/v1/wallet",
  operationId: "listWallet",
  access: "profile",
  response: z.array(WalletItem),
} as const satisfies RouteSpec;

export const putWalletItemRoute = {
  method: "put",
  path: "/v1/wallet/{id}",
  operationId: "putWalletItem",
  access: "profile",
  params: byId,
  body: WalletItemWrite,
  response: WalletItem,
} as const satisfies RouteSpec;

export const deleteWalletItemRoute = {
  method: "delete",
  path: "/v1/wallet/{id}",
  operationId: "deleteWalletItem",
  access: "profile",
  params: byId,
  query: wipe,
  response: z.union([WalletItem, Tombstone]),
} as const satisfies RouteSpec;

// Lines, stops, routes and segments: the Turfer's own. The catalogue follows
// in step 5.1.
export const listLinesRoute = {
  method: "get",
  path: "/v1/lines",
  operationId: "listLines",
  access: "profile",
  response: z.array(Line),
} as const satisfies RouteSpec;

export const putLineRoute = {
  method: "put",
  path: "/v1/lines/{id}",
  operationId: "putLine",
  access: "profile",
  params: byId,
  body: LineWrite,
  response: Line,
} as const satisfies RouteSpec;

export const deleteLineRoute = {
  method: "delete",
  path: "/v1/lines/{id}",
  operationId: "deleteLine",
  access: "profile",
  params: byId,
  query: wipe,
  response: Tombstone,
} as const satisfies RouteSpec;

export const listStopsRoute = {
  method: "get",
  path: "/v1/stops",
  operationId: "listStops",
  access: "profile",
  response: z.array(Stop),
} as const satisfies RouteSpec;

export const putStopRoute = {
  method: "put",
  path: "/v1/stops/{id}",
  operationId: "putStop",
  access: "profile",
  params: byId,
  body: StopWrite,
  response: Stop,
} as const satisfies RouteSpec;

export const deleteStopRoute = {
  method: "delete",
  path: "/v1/stops/{id}",
  operationId: "deleteStop",
  access: "profile",
  params: byId,
  query: wipe,
  response: StopWipe,
} as const satisfies RouteSpec;

export const listRoutesRoute = {
  method: "get",
  path: "/v1/routes",
  operationId: "listRoutes",
  access: "profile",
  response: z.array(Route),
} as const satisfies RouteSpec;

export const putRouteRoute = {
  method: "put",
  path: "/v1/routes/{id}",
  operationId: "putRoute",
  access: "profile",
  params: byId,
  body: RouteWrite,
  response: Route,
} as const satisfies RouteSpec;

export const deleteRouteRoute = {
  method: "delete",
  path: "/v1/routes/{id}",
  operationId: "deleteRoute",
  access: "profile",
  params: byId,
  query: wipe,
  response: Tombstone,
} as const satisfies RouteSpec;

// A segment is addressed by its two stops, in either order: one per pair and
// account.
const byPair = z
  .object({ stop_id: Uuid, other_stop_id: Uuid })
  .refine((pair) => pair.stop_id !== pair.other_stop_id, { path: ["other_stop_id"] });

export const listSegmentsRoute = {
  method: "get",
  path: "/v1/segments",
  operationId: "listSegments",
  access: "profile",
  response: z.array(Segment),
} as const satisfies RouteSpec;

export const putSegmentRoute = {
  method: "put",
  path: "/v1/segments/{stop_id}/{other_stop_id}",
  operationId: "putSegment",
  access: "profile",
  params: byPair,
  body: SegmentWrite,
  response: Segment,
} as const satisfies RouteSpec;

export const deleteSegmentRoute = {
  method: "delete",
  path: "/v1/segments/{stop_id}/{other_stop_id}",
  operationId: "deleteSegment",
  access: "profile",
  params: byPair,
  query: wipe,
  response: SegmentTombstone,
} as const satisfies RouteSpec;

// Shared data, the same for everyone and written only by the admin: it
// reaches no profile's data, so it needs no IDOR test, but only a signed-in
// Turfer needs it, so it asks for the session.
export const listRewardsRoute = {
  method: "get",
  path: "/v1/rewards",
  operationId: "listRewards",
  access: "session",
  response: z.array(Reward),
} as const satisfies RouteSpec;

export const getTariffsRoute = {
  method: "get",
  path: "/v1/tariffs",
  operationId: "getTariffs",
  access: "session",
  response: Tariffs,
} as const satisfies RouteSpec;

// The export and the import of an account's own data, in the format of
// packages/core/src/export. The export reads, the preview reads, and the
// import writes the whole file in one transaction, or nothing.
export const getExportRoute = {
  method: "get",
  path: "/v1/export",
  operationId: "getExport",
  access: "profile",
  response: ExportFile,
} as const satisfies RouteSpec;

// An export of a few years of rides is larger than an ordinary write: about
// 500 bytes a ride, so 15 MiB holds some 30,000 rides, eight years of the
// most an account may log. The densest file Turfer writes, a list of lines,
// has one value per 15 bytes; one per 12 leaves room for every file that
// fits, and keeps a body full of {} out (http/limits.ts).
//
// Not more: the server holds a file whole while it reads, checks and plans
// it. A first measurement gave 115 MB for 5 MiB, 206 MB for 15 MiB, 277 MB
// for 25 MiB and 431 MB for 49 MiB on made-up files full of rides, with a
// heap of 256 MB: more than that heap can hold, so memory of the process,
// not of the heap alone. In the production image, a file of 15 MiB (some
// 30,000 rides, 3,100 of them written) while passwords are hashed took at
// most 85 MiB of heap and 182 MiB for the whole container
// (tests/memory.test.ts, weekly). The heap is 384 MB (Dockerfile) in a
// container of 1024 MB (compose.yaml), and a server that runs out is
// stopped. A higher limit needs a new measurement first, or an import that
// reads its file in parts.
const importBytes = 15 * 1024 * 1024;
export const importBodyLimit = { bytes: importBytes, values: Math.floor(importBytes / 12) };

export const previewImportRoute = {
  method: "post",
  path: "/v1/import/preview",
  operationId: "previewImport",
  access: "profile",
  body: ImportPreviewRequest,
  response: ImportPreview,
  bodyLimit: importBodyLimit,
} as const satisfies RouteSpec;

export const postImportRoute = {
  method: "post",
  path: "/v1/import",
  operationId: "postImport",
  access: "profile",
  body: ImportRequest,
  response: ImportResult,
  bodyLimit: importBodyLimit,
} as const satisfies RouteSpec;

export const routes: RouteSpec[] = [
  sessionRoute,
  getMeRoute,
  putMeRoute,
  listRidesRoute,
  putRideRoute,
  deleteRideRoute,
  listChangesRoute,
  listLineColorsRoute,
  putLineColorRoute,
  deleteLineColorRoute,
  listWalletRoute,
  putWalletItemRoute,
  deleteWalletItemRoute,
  listLinesRoute,
  putLineRoute,
  deleteLineRoute,
  listStopsRoute,
  putStopRoute,
  deleteStopRoute,
  listRoutesRoute,
  putRouteRoute,
  deleteRouteRoute,
  listSegmentsRoute,
  putSegmentRoute,
  deleteSegmentRoute,
  listRewardsRoute,
  getTariffsRoute,
  getExportRoute,
  previewImportRoute,
  postImportRoute,
];

// The routes of the app that this description lacks, or knows under another
// method, address or name. A test keeps it empty, so that no route exists
// outside the description.
export function missingFromDescription(added: readonly Pick<RouteSpec, "method" | "path" | "operationId">[]): string[] {
  return added
    .filter(
      (route) =>
        !routes.some(
          (known) => known.method === route.method && known.path === route.path && known.operationId === route.operationId,
        ),
    )
    .map((route) => `${route.method.toUpperCase()} ${route.path} (${route.operationId})`);
}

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
    const error = { content: { "application/json": { schema: schemaOf(ApiErrorBody) } } };
    paths[r.path] ??= {};
    paths[r.path]![r.method] = {
      operationId: r.operationId,
      // Every route needs the session cookie, but a public one.
      security: r.access === "public" ? [] : [{ session: [] }],
      parameters: [...parameters("path", r.params), ...parameters("query", r.query)],
      ...(r.body ? { requestBody: { required: true, content: { "application/json": { schema: schemaOf(r.body, "input") } } } } : {}),
      responses: {
        "200": { description: "OK", content: { "application/json": { schema: schemaOf(r.response) } } },
        "400": { description: "Error code", ...error },
        "401": { description: "Error code", ...error },
        "403": { description: "Error code", ...error },
        "404": { description: "Error code", ...error },
        "409": { description: "Error code", ...error },
        "413": { description: "Error code", ...error },
        "415": { description: "Error code", ...error },
        "500": { description: "Error code", ...error },
        // server_busy, with Retry-After: only a large body waits for a turn.
        ...(r.bodyLimit !== undefined && takesLargeBodies(r.bodyLimit) ? { "503": { description: "Error code", ...error } } : {}),
      },
    };
  }
  // No servers: addresses come from the environment and stay out of the description.
  return {
    openapi: "3.1.0",
    info: { title: "Turfer API", version: "0.1.0" },
    components: { securitySchemes: { session: { type: "apiKey", in: "cookie", name: sessionCookie } } },
    paths,
  };
}

// The OpenAPI description of /v1, built in memory from the same zod schemas
// that validate requests: the app adds each route below with addRoute. It is
// never written to a file: the description belongs in turfer-ops, not in this
// public repository.
import {
  ApiErrorBody,
  Changes,
  Day,
  LineColor,
  LineColorWrite,
  Me,
  MeWrite,
  Ride,
  RideWrite,
  SessionState,
  Uuid,
  WalletItem,
  WalletItemWrite,
} from "@turfer/core";
import { z } from "zod";
import { sessionCookie } from "../auth/auth.ts";
import type { RouteSpec } from "../http/routes.ts";

export const sessionRoute = {
  method: "get",
  path: "/v1/session",
  operationId: "getSession",
  // Answers only for the cookie it gets, and names no account.
  access: "public",
  response: SessionState,
} as const satisfies RouteSpec;

// A wipe names the version it builds on, as every write does.
const wipe = z.object({ base_version: z.coerce.number().int().min(1) });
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
  response: Ride,
} as const satisfies RouteSpec;

export const listChangesRoute = {
  method: "get",
  path: "/v1/changes",
  operationId: "listChanges",
  access: "profile",
  query: z.object({ since: z.coerce.number().int().min(0) }),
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
  response: LineColor,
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
  response: WalletItem,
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
      // A route on a profile's data needs the session cookie; any other none.
      security: r.access === "profile" ? [{ session: [] }] : [],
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

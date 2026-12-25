// A route a Turfer adds: the stops of a line in order. What lies between two
// stops is a segment, which routes share: segmentsOnRoute lays them along.
import { z } from "zod";
import { BaseVersion, Uuid } from "./common.ts";
import { rule } from "./errors.ts";

// No route is longer than this, whatever the setting stops_per_route says.
export const maxStopsPerRoute = 200;

export const Route = z.object({
  id: Uuid,
  line_id: Uuid,
  stop_ids: z.array(Uuid),
  version: z.int(),
  deleted: z.boolean(),
});
export type Route = z.infer<typeof Route>;

export const RouteWrite = Route.omit({ id: true, version: true, deleted: true }).extend({
  // Each stop once, as in the prototype: "from here to there" then means one
  // stretch of the route.
  stop_ids: z
    .array(Uuid)
    .min(1)
    .max(maxStopsPerRoute)
    .refine((ids) => new Set(ids).size === ids.length, rule("route_stop_twice")),
  base_version: BaseVersion,
});
export type RouteWrite = z.infer<typeof RouteWrite>;

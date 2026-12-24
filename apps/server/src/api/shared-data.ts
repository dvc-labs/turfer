// /v1/rewards and /v1/tariffs: shared data, the same for everyone and written
// only by the admin (steps 5.8 and 6.10). No profile's data is in it, so it
// needs no IDOR test, but it does need a session: only a signed-in Turfer has
// a use for it, and an open route would let anyone make the database work,
// and show at once whatever is added to it later. The texts are read as
// plain jsonb, whatever the driver makes of their type. Where a price was
// found and when it was last checked is for the admin, and stays out of the
// answer.
import { Reward, type Tariffs } from "@turfer/core";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import { type AnyApp, addRoute } from "../http/routes.ts";
import { getTariffsRoute, listRewardsRoute } from "./openapi.ts";
import { type Api, signedIn } from "./profile.ts";

export function addSharedDataRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, api: Api): void {
  addRoute(app, listRewardsRoute, async ({ request, reply }) => {
    await signedIn(api, request, reply);
    const { rows } = await sql<Reward>`select id, code, name::jsonb as name, explanation::jsonb as explanation, rule, sort_order from app.reward
      where active order by sort_order, code`.execute(api.db);
    // A reward whose rule this version of Turfer cannot read, such as a rule
    // type of a later version, is left out: it never breaks the list.
    return rows.filter((row) => Reward.safeParse(row).success);
  });

  addRoute(app, getTariffsRoute, async ({ request, reply }) => {
    await signedIn(api, request, reply);
    const ageGroups = await sql<Tariffs["age_groups"][number]>`select code, min_age, max_age, sort_order
      from app.age_group order by sort_order, code`.execute(api.db);
    const products = await sql<Tariffs["products"][number]>`select code, kind, rides, period_months
      from app.product order by code`.execute(api.db);
    const tariffs = await sql<Tariffs["tariffs"][number]>`select p.code as product_code, g.code as age_group_code,
        t.price_cents, t.valid_from, t.valid_until
      from app.tariff t join app.product p on p.id = t.product_id join app.age_group g on g.id = t.age_group_id
      order by p.code, g.code, t.valid_from`.execute(api.db);
    return { age_groups: ageGroups.rows, products: products.rows, tariffs: tariffs.rows };
  });
}

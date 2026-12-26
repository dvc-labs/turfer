// /v1/wallet: the passes a Turfer sets up, as in the prototype. A ride
// without a wallet item is a single ticket, so the single ticket needs no row.
// Products from the shared list follow in step 5.9.
import type { WalletItem, WalletItemWrite } from "@turfer/core";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import { type AnyApp, addRoute } from "../http/routes.ts";
import { deleteWalletItemRoute, listWalletRoute, putWalletItemRoute } from "./openapi.ts";
import { type Api, type Trx, forProfile, forWrite, one, putVersioned, translated, wipeVersioned } from "./profile.ts";
import { namedPasses, passAsSent } from "./tombstones.ts";

export const walletColumns = sql`id, product_kind as kind, name, price_cents, start_date as first_day,
  end_date as last_day, minimum_rides, version, deleted_at is not null as deleted`;

const find = (trx: Trx, id: string) =>
  one(sql<WalletItem>`select ${walletColumns} from app.wallet_item where id = ${id} and product_kind = 'own'`, trx);

const written = ["name", "price_cents", "first_day", "last_day", "minimum_rides"] as const;
const samePass = (item: WalletItem, body: WalletItemWrite) => written.every((field) => item[field] === body[field]);

export function addWalletRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, api: Api): void {
  addRoute(app, listWalletRoute, ({ request, reply }) =>
    forProfile(api, request, reply, async (trx) => {
      const { rows } = await sql<WalletItem>`select ${walletColumns} from app.wallet_item
        where product_kind = 'own' and deleted_at is null order by start_date, created_at, id`.execute(trx);
      return rows;
    }),
  );

  addRoute(app, putWalletItemRoute, ({ params, body, request, reply }) =>
    translated(
      () =>
        forWrite(api, request, reply, async (trx, turfer) =>
          putVersioned({
            current: await find(trx, params.id),
            baseVersion: body.base_version,
            same: (item) => samePass(item, body),
            // An id that is someone else's meets their row: nothing is made.
            create: () =>
              one(
                sql<WalletItem>`insert into app.wallet_item
                  (id, profile_id, product_kind, name, price_cents, start_date, end_date, minimum_rides)
                  values (${params.id}, ${turfer.profileId}, 'own', ${body.name}, ${body.price_cents},
                    ${body.first_day}, ${body.last_day}, ${body.minimum_rides})
                  on conflict (id) do nothing
                  returning ${walletColumns}`,
                trx,
              ),
            change: async () =>
              (await one(
                sql<WalletItem>`update app.wallet_item set name = ${body.name}, price_cents = ${body.price_cents},
                  start_date = ${body.first_day}, end_date = ${body.last_day}, minimum_rides = ${body.minimum_rides},
                  deleted_at = null
                  where id = ${params.id} returning ${walletColumns}`,
                trx,
              ))!,
          }),
        ),
      { reference: [400, "reference_not_found"] },
    ),
  );

  // The answer is the tombstone, as in /v1/changes: whole while a ride that
  // lives still names the pass, since that ride shows it.
  addRoute(app, deleteWalletItemRoute, ({ params, query, request, reply }) =>
    forWrite(api, request, reply, async (trx) => {
      const wiped = await wipeVersioned({
        current: await find(trx, params.id),
        baseVersion: query.base_version,
        wipe: async () =>
          (await one(
            sql<WalletItem>`update app.wallet_item set deleted_at = now() where id = ${params.id} returning ${walletColumns}`,
            trx,
          ))!,
      });
      return passAsSent(wiped, await namedPasses(trx, [wiped]));
    }),
  );
}

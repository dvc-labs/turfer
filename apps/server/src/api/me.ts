// GET and PUT /v1/me: the settings of the signed-in Turfer. The theme lives
// in the account, so it is the same on every device once signed in. The
// language is on the account of sign-in (step 4.1 changes it).
import type { Me, ThemeChoice } from "@turfer/core";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import { getMeRoute, putMeRoute } from "./openapi.ts";
import { type Api, type Trx, type Turfer, forProfile, forWrite, one, putVersioned } from "./profile.ts";
import { type AnyApp, addRoute } from "../http/routes.ts";

export interface ProfileRow {
  theme: ThemeChoice;
  share_dashboard: boolean;
  version: number;
}

export const meOf = (row: ProfileRow, turfer: Turfer): Me => ({
  locale: turfer.locale,
  theme: row.theme,
  share_dashboard: row.share_dashboard,
  version: row.version,
});

export const profileColumns = sql`theme, share_dashboard, version`;

async function readProfile(trx: Trx) {
  const row = await one(sql<ProfileRow>`select ${profileColumns} from app.profile`, trx);
  if (!row) throw new Error("The profile is missing in its own transaction");
  return { ...row, deleted: false };
}

export function addMeRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, api: Api): void {
  addRoute(app, getMeRoute, ({ request, reply }) =>
    forProfile(api, request, reply, async (trx, turfer) => meOf(await readProfile(trx), turfer)),
  );

  addRoute(app, putMeRoute, ({ body, request, reply }) =>
    forWrite(api, request, reply, async (trx, turfer) => {
      const row = await putVersioned({
        current: await readProfile(trx),
        baseVersion: body.base_version,
        same: (current) => current.theme === body.theme,
        // The profile exists by now: forProfile made it.
        create: () => Promise.resolve(undefined),
        change: async () => ({
          ...(await one(sql<ProfileRow>`update app.profile set theme = ${body.theme} returning ${profileColumns}`, trx))!,
          deleted: false,
        }),
      });
      return meOf(row, turfer);
    }),
  );
}

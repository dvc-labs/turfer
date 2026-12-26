// /v1/export and /v1/import: the account's own data in the export format of
// packages/core/src/export, and an import of such a file (step 3.8).
//
// The plan of an import comes from planImport, the same function the played
// API and the preview use. The import writes it with the very functions of
// the routes of each kind (writeLine, writeStop, …), so it follows every rule
// they have, in one transaction: a write the server refuses halfway leaves
// nothing behind. The preview makes the same plan and writes nothing.
import { randomUUID } from "node:crypto";
import {
  type AccountRows,
  type ImportPlan,
  type ImportPreview,
  type ImportPreviewRequest,
  type ImportRequest,
  type ImportResult,
  type ImportRules,
  exportOf,
  importedText,
  planImport,
  readExport,
} from "@turfer/core";
import type { FastifyBaseLogger } from "fastify";
import { sql } from "kysely";
import { brusselsDay } from "../clock.ts";
import { ApiError } from "../http/errors.ts";
import { type AnyApp, addRoute } from "../http/routes.ts";
import { createSettings } from "../settings.ts";
import { changesOf } from "./changes.ts";
import { writeLineColor } from "./line-colors.ts";
import { writeRoute } from "./line-routes.ts";
import { writeLine } from "./lines.ts";
import { getExportRoute, postImportRoute, previewImportRoute } from "./openapi.ts";
import { type Api, type Trx, type Turfer, forProfile, forWrite } from "./profile.ts";
import { writeRide } from "./rides.ts";
import { writeSegment } from "./segments.ts";
import { writeStop } from "./stops.ts";

// Everything the account has of its own, wiped rows too, as one whole. The
// export and the preview take the profile row to share: a write of the
// account (forWrite takes it for update) then cannot commit halfway through
// the reading, and an import that is writing is waited for. /v1/changes
// reads without: a row it misses comes the next time, but a backup would
// lack it for good.
async function accountOf(api: Api, trx: Trx, turfer: Turfer): Promise<{ rows: AccountRows; cursor: number }> {
  await sql`select 1 from app.profile where id = ${turfer.profileId} for share`.execute(trx);
  const { cursor, lines, stops, routes, segments, line_colors, wallet, rides } = await changesOf(api, trx, turfer, 0);
  return { rows: { lines, stops, routes, segments, line_colors, wallet, rides }, cursor };
}

// Today in Brussels and the settings, as the routes of each kind read them.
async function rulesOf(api: Api, trx: Trx): Promise<ImportRules> {
  const settings = createSettings(trx, api.log);
  return {
    today: brusselsDay(api.clock),
    rides_per_day: await settings.get("rides_per_day"),
    own_lines: await settings.get("own_lines"),
    own_stops: await settings.get("own_stops"),
    own_routes: await settings.get("own_routes"),
    own_segments: await settings.get("own_segments"),
    stops_per_route: await settings.get("stops_per_route"),
  };
}

// The plan for a file, on what the account has now, and the cursor of that
// account. A file that is no export of Turfer, or a damaged one, and one of a
// newer Turfer, each have a code of their own; so does a plan the account's
// rules refuse. An import that names the cursor its preview saw is refused
// once the account changed since: the plan of now is not the one the Turfer
// was shown.
async function planned(api: Api, trx: Trx, turfer: Turfer, body: ImportPreviewRequest & Pick<ImportRequest, "base_cursor">): Promise<{ plan: ImportPlan; cursor: number }> {
  const reading = readExport(body.file);
  if (!reading.ok) throw new ApiError(400, reading.reason === "newer" ? "import_version_unsupported" : "import_file_invalid");
  const text = importedText(reading.file);
  if (!text) throw new ApiError(400, "import_file_invalid");
  const { rows, cursor } = await accountOf(api, trx, turfer);
  if (body.base_cursor !== undefined && body.base_cursor !== cursor) throw new ApiError(409, "version_conflict");
  const planning = planImport({
    file: text,
    account: rows,
    rules: await rulesOf(api, trx),
    keepFile: body.keep_file,
    newId: randomUUID,
  });
  if (!planning.ok) throw new ApiError(409, planning.code);
  return { plan: planning.plan, cursor };
}

const resultOf = ({ counts, conflicts }: ImportPlan): ImportResult => ({ counts, conflicts });

export function addImportExportRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>, api: Api): void {
  // A row that points at something the format cannot hold yet, such as a
  // line of the catalogue, makes exportOf throw: a 500 with the reason in the
  // log, never a backup that cannot be read again.
  addRoute(app, getExportRoute, ({ request, reply }) => forProfile(api, request, reply, async (trx, turfer) => exportOf((await accountOf(api, trx, turfer)).rows)));

  addRoute(app, previewImportRoute, ({ body, request, reply }) =>
    forProfile(api, request, reply, async (trx, turfer): Promise<ImportPreview> => {
      const { plan, cursor } = await planned(api, trx, turfer, body);
      return { ...resultOf(plan), cursor };
    }),
  );

  // In the order the rows point at each other: lines, stops, colours,
  // routes, segments, rides.
  addRoute(app, postImportRoute, ({ body, request, reply }) =>
    forWrite(api, request, reply, async (trx, turfer) => {
      const { plan } = await planned(api, trx, turfer, body);
      for (const { id, write } of plan.lines) await writeLine(api, trx, turfer, id, write);
      for (const { id, write } of plan.stops) await writeStop(api, trx, turfer, id, write);
      for (const { line_id, write } of plan.line_colors) await writeLineColor(trx, turfer, line_id, write);
      for (const { id, write } of plan.routes) await writeRoute(api, trx, turfer, id, write);
      for (const { stop_a_id, stop_b_id, write } of plan.segments) await writeSegment(api, trx, turfer, stop_a_id, stop_b_id, write);
      for (const { id, write } of plan.rides) await writeRide(api, trx, turfer, id, write);
      return resultOf(plan);
    }),
  );
}

// What the API gives of a wiped row: which row, its version and that it is
// wiped, never what it held. "Wipe" then wipes: a note or the name of a stop
// does not go to every device again with each full sync (review of phase
// 3). The database keeps what a row that lives still points at, such as the
// route a ride took; the export and the import read it there.
import type { LineColor, LineColorTombstone, Segment, SegmentTombstone, Tombstone, WalletItem } from "@turfer/core";
import { sql } from "kysely";
import type { Trx } from "./profile.ts";

export const tombstoneOf = ({ id, version }: { id: string; version: number }): Tombstone => ({ id, version, deleted: true });
export const segmentTombstoneOf = ({ stop_a_id, stop_b_id, version }: Segment): SegmentTombstone => ({
  stop_a_id,
  stop_b_id,
  version,
  deleted: true,
});
export const colourTombstoneOf = ({ line_id, version }: LineColor): LineColorTombstone => ({ line_id, version, deleted: true });

// The wiped passes among these that a ride which lives still names: such a
// ride shows its pass, so the pass comes whole.
export async function namedPasses(trx: Trx, items: readonly WalletItem[]): Promise<Set<string>> {
  const wiped = items.filter((item) => item.deleted).map((item) => item.id);
  if (wiped.length === 0) return new Set();
  const { rows } = await sql<{ id: string }>`select distinct wallet_item_id as id from app.ride
    where deleted_at is null and wallet_item_id = any(${wiped}::uuid[])`.execute(trx);
  return new Set(rows.map((row) => row.id));
}

export const passAsSent = (item: WalletItem, named: ReadonlySet<string>): WalletItem | Tombstone =>
  item.deleted && !named.has(item.id) ? tombstoneOf(item) : item;

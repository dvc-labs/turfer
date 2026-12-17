// The rules every table in the app schema follows, checked on the schema
// itself, so that a new table cannot forget one of them.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Env, freshDatabase } from "./harness.ts";

// Data that belongs to no one: the app reads all of it and writes none of it.
const shared = ["age_group", "product", "reward", "setting", "tariff"];
// The stops of a route are replaced as a whole, so the app may delete them.
const deletable = ["route_stop"];

interface Table {
  name: string;
  rls: boolean;
  policies: number;
  versioned: boolean;
  stamped: boolean;
  appCanWrite: boolean;
  appCanDelete: boolean;
}

describe("rules for every table in the app schema", () => {
  let env: Env;
  let tables: Table[];

  beforeAll(async () => {
    env = await freshDatabase();
    const result = await env.owner.query<Table>(`
      select c.relname as name, c.relrowsecurity as rls,
        (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
        exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'version' and not a.attisdropped) as versioned,
        exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'stamp' and t.tgenabled = 'O') as stamped,
        has_table_privilege('turfer_app', c.oid, 'insert') or has_table_privilege('turfer_app', c.oid, 'update') as "appCanWrite",
        has_table_privilege('turfer_app', c.oid, 'delete') or has_table_privilege('turfer_app', c.oid, 'truncate') as "appCanDelete"
      from pg_class c
      where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p')
      order by c.relname`);
    tables = result.rows;
  });
  afterAll(() => env.drop());

  it("finds the tables of the data model", () => {
    expect(tables.map((t) => t.name)).toEqual(
      expect.arrayContaining(["profile", "ride", "stop", "wallet_item", "turf_transaction", "referral_code"]),
    );
  });

  it("puts row security with a policy on every table, except the shared ones, which the app cannot write", () => {
    for (const t of tables) {
      if (shared.includes(t.name)) {
        expect({ table: t.name, appCanWrite: t.appCanWrite }).toEqual({ table: t.name, appCanWrite: false });
      } else {
        expect({ table: t.name, rls: t.rls, hasPolicy: t.policies > 0 })
          .toEqual({ table: t.name, rls: true, hasPolicy: true });
      }
    }
  });

  it("gives every table with a version the trigger that sets it", () => {
    for (const t of tables.filter((table) => table.versioned)) {
      expect({ table: t.name, stamped: t.stamped }).toEqual({ table: t.name, stamped: true });
    }
  });

  it("lets the app delete nothing: deleting is a tombstone", () => {
    for (const t of tables) {
      expect({ table: t.name, appCanDelete: t.appCanDelete })
        .toEqual({ table: t.name, appCanDelete: deletable.includes(t.name) });
    }
  });

  // A foreign key checks that a row exists, not whose it is, and it passes
  // row security. Every reference to a table with row security therefore
  // goes through require_ref, except the one to the profile itself. A key
  // over two columns (a ride's route on its line) adds a rule between rows
  // that are each checked on their own.
  it("checks the owner of every reference to a table with row security", async () => {
    const references = await env.owner.query<{ tbl: string; col: string; target: string; single: boolean; trigger: string | null }>(`
      select c.relname as tbl, a.attname as col, t.relname as target, cardinality(k.conkey) = 1 as single,
        (select pg_get_triggerdef(g.oid) from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'refs' and g.tgenabled = 'O') as trigger
      from pg_constraint k
      join pg_class c on c.oid = k.conrelid
      join pg_class t on t.oid = k.confrelid
      join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey)
      where k.contype = 'f' and c.relnamespace = 'app'::regnamespace and t.relnamespace = 'app'::regnamespace
        and t.relname <> 'profile' and t.relrowsecurity`);
    expect(references.rows.length).toBeGreaterThan(10);
    for (const r of references.rows) {
      const checked = r.trigger?.includes(r.single ? `'${r.col}', '${r.target}'` : `'${r.col}', '`) ?? false;
      expect({ reference: `${r.tbl}.${r.col}`, checked }).toEqual({ reference: `${r.tbl}.${r.col}`, checked: true });
    }
  });
});

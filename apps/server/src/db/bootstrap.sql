-- Run once per environment as the database superuser, before the first
-- migration. It holds no passwords: those are set afterwards with
-- ALTER ROLE ... PASSWORD and kept only in the environment. Running it again
-- changes nothing.
--
-- turfer_migrate  owns the schemas and tables; only the migration job logs in with it
-- turfer_app      reads and writes app data, row by row for one profile
-- turfer_auth     reads and writes the auth tables, for Better Auth only
-- turfer_backup   reads the data of Turfer, writes nothing
do $$
declare
  r text;
begin
  foreach r in array array['turfer_migrate', 'turfer_app', 'turfer_auth', 'turfer_backup'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I login', r);
    end if;
  end loop;
end
$$;

-- pg_dump must see every row, so the backup role passes row security. It
-- gets read rights only, and only on the schemas of Turfer: migration 0009
-- grants them. pg_read_all_data would also open the catalogue of roles, with
-- the hash of every password, so an environment that still has it loses it
-- here. On such an environment, run migration 0009 first.
alter role turfer_backup bypassrls;
revoke pg_read_all_data from turfer_backup;

-- Only these roles connect, and only the migration role creates schemas.
-- Revoking from PUBLIC also takes away temporary tables.
do $$
begin
  execute format('revoke all on database %I from public', current_database());
  execute format('grant connect on database %I to turfer_migrate, turfer_app, turfer_auth, turfer_backup', current_database());
  execute format('grant create on database %I to turfer_migrate', current_database());
end
$$;
revoke all on schema public from public;

-- The roles of Turfer have no business in the maintenance database.
do $$
begin
  if exists (select 1 from pg_database where datname = 'postgres') then
    revoke connect on database postgres from public;
  end if;
end
$$;

-- Nobody makes a large object: Turfer uses none, and pg_dump fails on one it
-- may not read, so a single one would break every backup from then on.
revoke execute on function lo_creat(integer), lo_create(oid), lo_from_bytea(oid, bytea),
  lo_import(text), lo_import(text, oid) from public;

-- Server timestamps leave the database in UTC. A day in Brussels is always
-- asked for on purpose, with app.brussels_date.
alter role turfer_migrate set timezone to 'UTC';
alter role turfer_app set timezone to 'UTC';
alter role turfer_auth set timezone to 'UTC';
alter role turfer_backup set timezone to 'UTC';

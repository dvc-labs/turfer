-- Run once per environment as the database superuser, before the first
-- migration. It holds no passwords: those are set afterwards with
-- ALTER ROLE ... PASSWORD and kept only in the environment. Running it again
-- changes nothing.
--
-- turfer_migrate  owns the schemas and tables; only the migration job logs in with it
-- turfer_app      reads and writes app data, row by row for one profile
-- turfer_auth     reads and writes the auth tables, for Better Auth only
-- turfer_backup   reads everything, writes nothing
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
-- gets read rights only.
alter role turfer_backup bypassrls;
grant pg_read_all_data to turfer_backup;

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

-- Server timestamps leave the database in UTC. A day in Brussels is always
-- asked for on purpose, with app.brussels_date.
alter role turfer_migrate set timezone to 'UTC';
alter role turfer_app set timezone to 'UTC';
alter role turfer_auth set timezone to 'UTC';
alter role turfer_backup set timezone to 'UTC';

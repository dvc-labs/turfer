-- Schemas, the extension for tariff periods, and the helpers every table uses.
-- Runs as turfer_migrate, which owns everything it creates.

create schema app;
create schema auth;
create schema ext;
revoke all on schema app, auth, ext from public;
grant usage on schema app to turfer_app;
grant usage on schema auth to turfer_auth;

-- Functions are not callable by everyone; each gets its own grant.
alter default privileges in schema app revoke execute on functions from public;

-- btree_gist lets one constraint forbid two tariffs for the same period.
create extension btree_gist schema ext;

-- The profile of the current request, set with set_config(..., true) at the
-- start of each transaction. Unset or empty means no profile: every policy
-- then matches no row, so the database fails closed.
create function app.current_profile_id() returns uuid
  language sql stable
  as $$ select nullif(current_setting('app.profile_id', true), '')::uuid $$;

-- The day a server timestamp (created_at and the like) falls on in Brussels,
-- for scheduled jobs. Never cast a timestamptz to a date without it: a plain
-- cast uses the session's time zone, which is UTC.
create function app.brussels_date(moment timestamptz) returns date
  language sql stable
  as $$ select (moment at time zone 'Europe/Brussels')::date $$;

grant execute on function app.current_profile_id(), app.brussels_date(timestamptz) to turfer_app;

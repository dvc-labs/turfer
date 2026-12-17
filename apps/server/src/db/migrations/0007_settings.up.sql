-- Values the admin changes without a new release, such as the number of rides
-- per day. The code holds the default and the rules of every key, so a row
-- here only overrides. The app reads them; only the admin (step 5.2) writes.
-- What protects accounts is never a setting.

create table app.setting (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{0,62}$'),
  value jsonb not null,
  updated_at timestamptz not null default now()
);

grant select on app.setting to turfer_app;

-- Profiles, the sync clock, row security, and the catalogue of lines, stops,
-- routes and segments. A row without an owner (profile_id null) belongs to
-- the catalogue; a row with an owner is private to that profile.

-- A profile owns all app data. Its id is random and the only link to the
-- identity (auth.user.profileId). Deleting the user deletes the profile and,
-- through it, every row of that person.
create table app.profile (
  id uuid primary key references auth."user" ("profileId") on delete cascade,
  theme text not null default 'system' check (theme in ('system', 'light', 'dark')),
  share_dashboard boolean not null default false,
  onboarded_at timestamptz,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Every write to a profile's rows takes the next number from its clock. The
-- clock row stays locked until the transaction ends, so for one profile the
-- numbers follow the order of the commits. A device that saw number N asks
-- for everything above N and misses nothing, deletions included. Only the
-- stamp trigger moves the clock: a clock set back would hand out numbers a
-- device has already passed, and that device would miss changes.
create table app.sync_clock (
  profile_id uuid primary key
    references app.profile (id) on delete cascade deferrable initially deferred,
  last_version integer not null
);

create function app.next_version(owner uuid) returns integer
  language sql volatile
  as $$
    insert into app.sync_clock as c (profile_id, last_version) values (owner, 1)
    on conflict (profile_id) do update set last_version = c.last_version + 1
    returning last_version
  $$;

-- Sets version and updated_at on every insert and update. The argument names
-- the owner column. Catalogue rows (no owner) only get the time. It runs as
-- its owner, so it can advance a clock that the app may only read; a trigger
-- function cannot be called on its own.
create function app.stamp() returns trigger
  language plpgsql security definer
  set search_path = pg_catalog, pg_temp
  as $$
declare
  owner uuid := (to_jsonb(new) ->> tg_argv[0])::uuid;
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id then
      raise exception using errcode = '23514', message = 'id_immutable';
    end if;
    new.created_at := old.created_at;
  end if;
  new.updated_at := statement_timestamp();
  if owner is not null then
    new.version := app.next_version(owner);
  end if;
  return new;
end
$$;

-- Foreign keys check that a row exists, not whose it is, and they ignore row
-- security. On their own they would let a ride point at another person's
-- private stop. Arguments come in threes: column, table, rule. "same": the
-- other row has the same owner. "shared": it belongs to the catalogue or to
-- the same owner. "visible": row security lets the current profile see it,
-- for a table without a single owner. Missing and not yours give the same
-- error.
create function app.require_ref() returns trigger
  language plpgsql
  as $$
declare
  row_owner uuid := (to_jsonb(new) ->> 'profile_id')::uuid;
  ref uuid;
  rule text;
  hit boolean;
  ref_owner uuid;
  i integer := 0;
begin
  while i < tg_nargs loop
    ref := (to_jsonb(new) ->> tg_argv[i])::uuid;
    rule := tg_argv[i + 2];
    if rule not in ('same', 'shared', 'visible') then
      raise exception 'require_ref: unknown rule %', rule;
    end if;
    if ref is not null then
      hit := null;
      ref_owner := null;
      if rule = 'visible' then
        execute format('select true from app.%I where id = $1', tg_argv[i + 1])
          into hit using ref;
      else
        execute format('select true, profile_id from app.%I where id = $1', tg_argv[i + 1])
          into hit, ref_owner using ref;
      end if;
      if hit is null
        or (rule = 'same' and ref_owner is distinct from row_owner)
        or (rule = 'shared' and ref_owner is not null and ref_owner is distinct from row_owner)
      then
        raise exception using errcode = '23503', message = 'reference_not_found', detail = tg_argv[i];
      end if;
    end if;
    i := i + 3;
  end loop;
  return new;
end
$$;


create trigger stamp before insert or update on app.profile
  for each row execute function app.stamp('id');

create table app.line (
  id uuid primary key default uuidv7(),
  profile_id uuid references app.profile (id) on delete cascade,
  -- Where a catalogue row comes from; a private row has no source.
  source text check (source in ('delijn', 'admin')),
  -- The fixed id at De Lijn.
  source_id text,
  -- As on the bus, for example 34. Not unique: several regions use the same number.
  public_number text not null,
  description text,
  color text check (color ~ '^#[0-9A-F]{6}$'),
  text_color text check (text_color ~ '^#[0-9A-F]{6}$'),
  -- Gone at the source: marked, never deleted, so old rides stay right.
  removed_at timestamptz,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint line_owner_or_source_check check ((profile_id is null) = (source is not null)),
  constraint line_source_id_check check (source_id is null or source = 'delijn'),
  unique (source, source_id)
);

create table app.stop (
  id uuid primary key default uuidv7(),
  profile_id uuid references app.profile (id) on delete cascade,
  source text check (source in ('delijn', 'admin')),
  source_id text,
  -- The stop number as printed at the stop. Text, so leading zeros survive.
  stop_number text,
  -- Never translated.
  name text not null,
  municipality text,
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  removed_at timestamptz,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint stop_owner_or_source_check check ((profile_id is null) = (source is not null)),
  constraint stop_source_id_check check (source_id is null or source = 'delijn'),
  unique (source, source_id)
);

create table app.route (
  id uuid primary key default uuidv7(),
  profile_id uuid references app.profile (id) on delete cascade,
  line_id uuid not null references app.line (id),
  source text check (source in ('delijn', 'admin')),
  source_id text,
  -- Direction or destination, as the source names it.
  name text,
  removed_at timestamptz,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint route_owner_or_source_check check ((profile_id is null) = (source is not null)),
  -- Lets a ride require that its route runs on its line.
  constraint route_line_key unique (id, line_id),
  unique (source, source_id)
);

-- The stops of a route in order. They belong to the route: same owner, and
-- they are replaced as a whole, so this table has no version of its own.
create table app.route_stop (
  route_id uuid not null references app.route (id) on delete cascade,
  position smallint not null check (position >= 0),
  profile_id uuid references app.profile (id) on delete cascade,
  stop_id uuid not null references app.stop (id),
  primary key (route_id, position)
);

-- A segment is one pair of neighbouring stops, shared by every line that
-- runs between them, in either direction: stop_a_id is the smaller id.
create table app.segment (
  id uuid primary key default uuidv7(),
  profile_id uuid references app.profile (id) on delete cascade,
  stop_a_id uuid not null references app.stop (id),
  stop_b_id uuid not null references app.stop (id),
  -- Typed in by hand, never estimated. Metres and seconds: whole numbers, exact.
  distance_m integer check (distance_m > 0),
  duration_s integer check (duration_s > 0),
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint segment_pair_order_check check (stop_a_id < stop_b_id),
  constraint segment_pair_key unique nulls not distinct (profile_id, stop_a_id, stop_b_id)
);

create table app.line_color (
  id uuid primary key,
  profile_id uuid not null references app.profile (id) on delete cascade,
  line_id uuid not null references app.line (id),
  color text not null check (color ~ '^#[0-9A-F]{6}$'),
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (profile_id, line_id)
);

create table app.favorite (
  id uuid primary key,
  profile_id uuid not null references app.profile (id) on delete cascade,
  line_id uuid references app.line (id),
  stop_id uuid references app.stop (id),
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (num_nonnulls(line_id, stop_id) = 1),
  unique nulls not distinct (profile_id, line_id, stop_id)
);

create index line_profile_idx on app.line (profile_id);
create index stop_profile_idx on app.stop (profile_id);
create index route_profile_idx on app.route (profile_id);
create index segment_profile_idx on app.segment (profile_id);

create trigger stamp before insert or update on app.line for each row execute function app.stamp('profile_id');
create trigger stamp before insert or update on app.stop for each row execute function app.stamp('profile_id');
create trigger stamp before insert or update on app.route for each row execute function app.stamp('profile_id');
create trigger stamp before insert or update on app.segment for each row execute function app.stamp('profile_id');
create trigger stamp before insert or update on app.line_color for each row execute function app.stamp('profile_id');
create trigger stamp before insert or update on app.favorite for each row execute function app.stamp('profile_id');

create trigger refs before insert or update on app.route
  for each row execute function app.require_ref('line_id', 'line', 'shared');
create trigger refs before insert or update on app.route_stop
  for each row execute function app.require_ref('route_id', 'route', 'same', 'stop_id', 'stop', 'shared');
create trigger refs before insert or update on app.segment
  for each row execute function app.require_ref('stop_a_id', 'stop', 'shared', 'stop_b_id', 'stop', 'shared');
create trigger refs before insert or update on app.line_color
  for each row execute function app.require_ref('line_id', 'line', 'shared');
create trigger refs before insert or update on app.favorite
  for each row execute function app.require_ref('line_id', 'line', 'shared', 'stop_id', 'stop', 'shared');

-- Row security. The app sees its own rows and, for the catalogue tables, the
-- rows without an owner. It writes only its own rows. No role has a DELETE
-- grant on rows that sync: deleting is setting deleted_at (a tombstone).
alter table app.profile enable row level security;
alter table app.sync_clock enable row level security;
alter table app.line enable row level security;
alter table app.stop enable row level security;
alter table app.route enable row level security;
alter table app.route_stop enable row level security;
alter table app.segment enable row level security;
alter table app.line_color enable row level security;
alter table app.favorite enable row level security;

create policy own on app.profile to turfer_app
  using (id = app.current_profile_id()) with check (id = app.current_profile_id());
create policy own on app.sync_clock to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());
create policy own on app.line_color to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());
create policy own on app.favorite to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());

create policy read on app.line for select to turfer_app
  using (profile_id is null or profile_id = app.current_profile_id());
create policy write on app.line for insert to turfer_app
  with check (profile_id = app.current_profile_id());
create policy change on app.line for update to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());

create policy read on app.stop for select to turfer_app
  using (profile_id is null or profile_id = app.current_profile_id());
create policy write on app.stop for insert to turfer_app
  with check (profile_id = app.current_profile_id());
create policy change on app.stop for update to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());

create policy read on app.route for select to turfer_app
  using (profile_id is null or profile_id = app.current_profile_id());
create policy write on app.route for insert to turfer_app
  with check (profile_id = app.current_profile_id());
create policy change on app.route for update to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());

create policy read on app.route_stop for select to turfer_app
  using (profile_id is null or profile_id = app.current_profile_id());
create policy write on app.route_stop for insert to turfer_app
  with check (profile_id = app.current_profile_id());
create policy change on app.route_stop for update to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());
create policy remove on app.route_stop for delete to turfer_app
  using (profile_id = app.current_profile_id());

create policy read on app.segment for select to turfer_app
  using (profile_id is null or profile_id = app.current_profile_id());
create policy write on app.segment for insert to turfer_app
  with check (profile_id = app.current_profile_id());
create policy change on app.segment for update to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());

grant select on app.sync_clock to turfer_app;
grant select, insert, update on app.profile, app.line, app.stop, app.route,
  app.segment, app.line_color, app.favorite to turfer_app;
grant select, insert, update, delete on app.route_stop to turfer_app;

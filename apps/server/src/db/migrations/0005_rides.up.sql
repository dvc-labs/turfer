-- Rides. The day and the times are kept as they stand on the clock in
-- Brussels: the way the rider types them and the timetable shows them. There
-- is no time zone to convert, so no ride can move to another day or hour.
-- An arrival earlier than the departure is after midnight.

create table app.ride (
  -- Made by the client, so a retry after a lost answer cannot create a twin.
  id uuid primary key,
  profile_id uuid not null references app.profile (id) on delete cascade,
  service_date date not null,
  line_id uuid not null references app.line (id),
  route_id uuid,
  from_stop_id uuid not null references app.stop (id),
  to_stop_id uuid not null references app.stop (id),
  planned_departure time(0) check (planned_departure < '24:00'),
  planned_arrival time(0) check (planned_arrival < '24:00'),
  -- Minutes late, as the artefact keeps them; negative is early.
  departure_delay_min smallint check (departure_delay_min between -1440 and 1440),
  arrival_delay_min smallint check (arrival_delay_min between -1440 and 1440),
  -- Typed in by hand, never estimated.
  distance_m integer check (distance_m > 0),
  detour boolean not null default false,
  -- Empty: a single ticket.
  wallet_item_id uuid references app.wallet_item (id),
  -- Encrypted by the app before it gets here; the database never sees the text.
  note text,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (from_stop_id <> to_stop_id),
  -- The route, when there is one, runs on the ride's line.
  constraint ride_route_on_line_fkey foreign key (route_id, line_id) references app.route (id, line_id)
);

create index ride_profile_day_idx on app.ride (profile_id, service_date);
create index ride_profile_version_idx on app.ride (profile_id, version);

create trigger stamp before insert or update on app.ride
  for each row execute function app.stamp('profile_id');
create trigger refs before insert or update on app.ride
  for each row execute function app.require_ref(
    'line_id', 'line', 'shared',
    'route_id', 'route', 'shared',
    'from_stop_id', 'stop', 'shared',
    'to_stop_id', 'stop', 'shared',
    'wallet_item_id', 'wallet_item', 'same'
  );

alter table app.ride enable row level security;
create policy own on app.ride to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());

grant select, insert, update on app.ride to turfer_app;

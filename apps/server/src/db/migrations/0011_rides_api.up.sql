-- What the rides API needs, added while no real ride exists yet: later this
-- would be a migration on real data.

-- Bus or tram: from route_type in the timetable data of the catalogue, chosen
-- by the Turfer for a line of their own. No default once the column exists,
-- so every writer says which.
alter table app.line add column mode text not null default 'bus' check (mode in ('bus', 'tram'));
alter table app.line alter column mode drop default;

-- Who runs the line, as a code. De Lijn unless said otherwise, so that another
-- operator needs no migration.
alter table app.line add column operator text not null default 'delijn' check (operator ~ '^[a-z0-9_]{1,32}$');

-- Where a ride's distance comes from: the catalogue when it knows the distance
-- between the two stops, or what the Turfer typed. The server decides; a
-- distance always has a source, and only a distance has one.
alter table app.ride add column distance_source text check (distance_source in ('catalogue', 'manual'));
alter table app.ride add constraint ride_distance_has_source check ((distance_m is null) = (distance_source is null));
comment on column app.ride.distance_m is
  'Metres. From the catalogue of De Lijn when it knows the distance between the two stops, which then wins over what was typed; otherwise typed in by hand. Never estimated.';
comment on column app.segment.distance_m is
  'Metres. From the catalogue of De Lijn for a segment of the catalogue; typed in by hand for one of the Turfer''s own. Never estimated.';

-- The number on the bus or tram, for those who note it.
alter table app.ride add column vehicle_number text check (char_length(vehicle_number) between 1 and 20);

-- A note is at most 30 characters and arrives encrypted, so the database
-- cannot count them; it refuses anything far longer than such a note.
alter table app.ride add constraint ride_note_size_check check (char_length(note) <= 400);

-- Turfer counts rides from 1 December 2026 (Brussels). The shared schema
-- refuses an earlier day; this is the second lock. A ride later than today is
-- for the server to refuse: the time of day has no place in a CHECK.
alter table app.ride add constraint ride_first_day_check check (service_date >= date '2026-12-01');

-- Two rides of one account cannot leave at the same time on the same day. A
-- wiped ride frees its time; a ride without a time has nothing to compare.
create unique index ride_departure_key on app.ride (profile_id, service_date, planned_departure)
  where deleted_at is null;

-- A pass of one's own, as in the prototype: a name, a price, its first and
-- last day (start_date and end_date) and a goal in rides. It names no product;
-- a product from the shared list names no such fields. An account may hold
-- several.
alter table app.wallet_item alter column product_id drop not null;
alter table app.wallet_item add column name text check (char_length(name) between 1 and 60);
alter table app.wallet_item add column price_cents integer check (price_cents >= 0);
alter table app.wallet_item add column end_date date;
alter table app.wallet_item add column minimum_rides smallint check (minimum_rides between 1 and 40);
alter table app.wallet_item add constraint wallet_item_own_has_no_product
  check ((product_kind = 'own') = (product_id is null));
alter table app.wallet_item add constraint wallet_item_own_complete
  check (product_kind <> 'own' or (
    name is not null and price_cents is not null and start_date is not null
    and end_date is not null and end_date >= start_date and minimum_rides is not null
  ));

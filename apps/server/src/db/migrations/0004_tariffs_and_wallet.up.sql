-- The tariff module and the wallet. Tariffs are shared data: the app reads
-- them and only the admin writes them (step 5.8). Not one price is set here.

create table app.age_group (
  id uuid primary key default uuidv7(),
  -- The label comes from the translation files.
  code text not null unique check (code ~ '^[a-z0-9_]+$'),
  min_age smallint check (min_age >= 0),
  max_age smallint check (max_age >= min_age),
  sort_order smallint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table app.product (
  id uuid primary key default uuidv7(),
  code text not null unique check (code ~ '^[a-z0-9_]+$'),
  kind text not null check (kind in ('single', 'ride_card', 'period', 'promo')),
  -- Rides on a ride card.
  rides smallint check (rides > 0),
  -- Length of a subscription.
  period_months smallint check (period_months in (1, 3, 12)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'ride_card') = (rides is not null)),
  check ((kind = 'period') = (period_months is not null)),
  unique (id, kind)
);

-- A price for one product and age group over a period. A price increase is a
-- new row from a new date; the old row stays for older rides.
create table app.tariff (
  id uuid primary key default uuidv7(),
  product_id uuid not null references app.product (id),
  age_group_id uuid not null references app.age_group (id),
  -- Whole cents: money is never a fraction.
  price_cents integer not null check (price_cents >= 0),
  valid_from date not null,
  -- The first day it no longer applies; empty while it still does.
  valid_until date,
  -- Where the price was found, and when Dave last checked it.
  source text not null,
  checked_on date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (valid_until is null or valid_until > valid_from),
  constraint tariff_no_overlap exclude using gist (
    product_id with =, age_group_id with =, daterange(valid_from, valid_until) with &&
  )
);

-- The age group a profile chose, from a given day. A change applies from
-- then on; older rides keep the group of their day. No birth date is kept.
create table app.profile_age_group (
  id uuid primary key default uuidv7(),
  profile_id uuid not null references app.profile (id) on delete cascade,
  age_group_id uuid not null references app.age_group (id),
  valid_from date not null,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (profile_id, valid_from)
);

-- A travel product in a wallet. The single ticket needs no row: a ride
-- without a wallet item is a single ticket.
create table app.wallet_item (
  id uuid primary key,
  profile_id uuid not null references app.profile (id) on delete cascade,
  product_id uuid not null,
  -- Copied from the product, so that the checks below can see it.
  product_kind text not null,
  start_date date,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (product_id, product_kind) references app.product (id, kind),
  constraint wallet_item_not_single check (product_kind <> 'single'),
  -- A subscription cannot be saved without the day it starts.
  constraint wallet_item_period_start check (product_kind <> 'period' or start_date is not null)
);

create trigger stamp before insert or update on app.profile_age_group
  for each row execute function app.stamp('profile_id');
create trigger stamp before insert or update on app.wallet_item
  for each row execute function app.stamp('profile_id');

alter table app.profile_age_group enable row level security;
alter table app.wallet_item enable row level security;
create policy own on app.profile_age_group to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());
create policy own on app.wallet_item to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());

grant select on app.age_group, app.product, app.tariff to turfer_app;
grant select, insert, update on app.profile_age_group, app.wallet_item to turfer_app;

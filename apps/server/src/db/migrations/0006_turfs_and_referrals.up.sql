-- Rewards, Turf transactions and referral codes. Turfs only come into being
-- as rows in turf_transaction; the balance is their sum. The app may add a
-- row, never change or remove one.

create table app.reward (
  id uuid primary key default uuidv7(),
  -- Name and text come from the translation files.
  code text not null unique check (code ~ '^[a-z0-9_]+$'),
  turfs integer not null check (turfs > 0),
  -- The condition, defined by the admin (step 6.10).
  rule jsonb not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table app.reward_earned (
  id uuid primary key default uuidv7(),
  profile_id uuid not null references app.profile (id) on delete cascade,
  reward_id uuid not null references app.reward (id),
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A reward counts once.
  unique (profile_id, reward_id)
);

create table app.referral_code (
  profile_id uuid primary key references app.profile (id) on delete cascade,
  -- Six characters without look-alikes: no 0, O, 1, I or L.
  code text not null unique check (code ~ '^[2-9A-HJKMNP-Z]{6}$'),
  created_at timestamptz not null default now()
);

create table app.referral (
  id uuid primary key default uuidv7(),
  inviter_profile_id uuid not null references app.profile (id) on delete cascade,
  -- A new Turfer enters one code, once.
  invitee_profile_id uuid not null unique references app.profile (id) on delete cascade,
  created_at timestamptz not null default now(),
  check (inviter_profile_id <> invitee_profile_id)
);

create table app.turf_transaction (
  id uuid primary key default uuidv7(),
  profile_id uuid not null references app.profile (id) on delete cascade,
  -- Negative to correct an earlier booking, for example for a deleted ride.
  amount integer not null check (amount <> 0),
  reason text not null check (reason in ('ride', 'reward', 'referral', 'correction')),
  ride_id uuid references app.ride (id),
  reward_id uuid references app.reward (id),
  referral_id uuid references app.referral (id) on delete set null,
  -- The Brussels day it counts for, for the daily cap.
  booked_on date not null,
  -- Says what the booking is for, so the same booking cannot happen twice.
  idempotency_key text not null,
  version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (profile_id, idempotency_key)
);

create index turf_transaction_profile_idx on app.turf_transaction (profile_id, booked_on);

create trigger stamp before insert or update on app.reward_earned
  for each row execute function app.stamp('profile_id');
create trigger stamp before insert or update on app.turf_transaction
  for each row execute function app.stamp('profile_id');
-- A referral has two profiles and no single owner: a booking may only name
-- one that its own profile takes part in.
create trigger refs before insert or update on app.turf_transaction
  for each row execute function app.require_ref('ride_id', 'ride', 'same', 'referral_id', 'referral', 'visible');

alter table app.reward_earned enable row level security;
alter table app.referral_code enable row level security;
alter table app.referral enable row level security;
alter table app.turf_transaction enable row level security;

create policy own on app.reward_earned to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());
create policy own on app.referral_code to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());
create policy own on app.referral for select to turfer_app
  using (app.current_profile_id() in (inviter_profile_id, invitee_profile_id));
create policy own on app.turf_transaction to turfer_app
  using (profile_id = app.current_profile_id()) with check (profile_id = app.current_profile_id());

-- The one door between two profiles for referrals. It runs as the owner, so
-- it can look up another profile's code, and it answers with a code only.
-- The rules for rewarding (step 6.12) come later.
create function app.redeem_referral(entered text) returns text
  language plpgsql security definer
  set search_path = pg_catalog, pg_temp
  as $$
declare
  me uuid := app.current_profile_id();
  inviter uuid;
begin
  if me is null then
    return 'no_profile';
  end if;
  select profile_id into inviter from app.referral_code where code = upper(entered);
  if inviter is null then
    return 'unknown_code';
  end if;
  if inviter = me then
    return 'own_code';
  end if;
  insert into app.referral (inviter_profile_id, invitee_profile_id) values (inviter, me)
    on conflict (invitee_profile_id) do nothing;
  if not found then
    return 'already_redeemed';
  end if;
  return 'redeemed';
end
$$;

grant execute on function app.redeem_referral(text) to turfer_app;
grant select on app.reward to turfer_app;
grant select, insert on app.reward_earned, app.turf_transaction, app.referral_code to turfer_app;
grant select on app.referral to turfer_app;

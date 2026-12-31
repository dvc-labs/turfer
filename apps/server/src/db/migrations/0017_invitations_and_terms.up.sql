-- Registration with e-mail and password (step 4.1).
--
-- The addresses that may register while registration is invite_only. Only
-- the admin adds one: until the admin screens exist, with a statement as the
-- owner of the database (migrations.md in turfer-ops). The address is kept
-- as the library keeps it, in small letters, and an invitation lapses after
-- 30 days. Better Auth's gate reads it as turfer_auth (validateUserInfo in
-- auth.ts), which may also clear an invitation that lapsed, but never add one.
create table auth.invitation (
  address text primary key,
  invited_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  constraint invitation_address_check check (
    address = lower(address) and char_length(address) between 3 and 254 and address ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$'
  ),
  constraint invitation_expiry_check check (expires_at > invited_at)
);
grant select, delete on auth.invitation to turfer_auth;

-- The terms an account agreed to, and when, together with the declaration
-- that its Turfer is 13 or older: the browser sends only two plain yeses,
-- the server writes the version and the time. Both or neither: an account
-- made before this step, or with Google before 4.1, has neither until it
-- agrees to the final terms (step 7.1). Better Auth writes both as extra
-- fields of the user (auth.ts).
alter table auth."user" add column "termsVersion" text;
alter table auth."user" add column "termsAcceptedAt" timestamptz;
alter table auth."user" add constraint user_terms_check check (("termsVersion" is null) = ("termsAcceptedAt" is null));

-- An account whose address was never confirmed lapses after 24 hours; the
-- next registration clears such accounts, a few at a time, by their age.
create index user_unconfirmed_created_idx on auth."user" ("createdAt") where not "emailVerified";

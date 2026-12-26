-- Whether a session stays signed in: the switch on the sign-in screen. On, a
-- session lasts at most 30 days from signing in; off, at most one day. The
-- server ends a session past its limit at the next request
-- (apps/server/src/auth/sessions.ts), whatever the browser kept. Better Auth
-- writes the column as an extra field of the session (auth.ts).
--
-- A session from before this migration was never asked, so it counts as off:
-- one older than a day ends, and its browser signs in again.
alter table auth.session add column "staySignedIn" boolean not null default false;

-- The app checks at its start that the database has exactly the migrations
-- of its own version (step 2.7b). It reads their names only: not when they
-- ran, not the lock, and it changes nothing.
grant usage on schema migration to turfer_app;
grant select (name) on migration.kysely_migration to turfer_app;

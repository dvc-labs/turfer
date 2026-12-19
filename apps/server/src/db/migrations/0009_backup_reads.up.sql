-- The backup role reads the data of Turfer, and nothing else. Until now it
-- had pg_read_all_data, which also opens the catalogue of roles with the hash
-- of every password. bootstrap.sql takes that membership away; this gives
-- the role what pg_dump needs instead: the schemas of Turfer, their tables
-- and their sequences, also the ones that come later.
grant usage on schema app, auth, ext, migration to turfer_backup;
grant select on all tables in schema app, auth, migration to turfer_backup;
grant select on all sequences in schema app, auth, migration to turfer_backup;
alter default privileges in schema app, auth, migration grant select on tables to turfer_backup;
alter default privileges in schema app, auth, migration grant select on sequences to turfer_backup;

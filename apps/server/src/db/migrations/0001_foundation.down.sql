drop function app.brussels_date(timestamptz);
drop function app.current_profile_id();
drop extension btree_gist;
alter default privileges in schema app grant execute on functions to public;
drop schema ext;
drop schema auth;
drop schema app;

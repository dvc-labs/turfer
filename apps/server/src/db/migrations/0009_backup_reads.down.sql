alter default privileges in schema app, auth, migration revoke select on sequences from turfer_backup;
alter default privileges in schema app, auth, migration revoke select on tables from turfer_backup;
revoke select on all sequences in schema app, auth, migration from turfer_backup;
revoke select on all tables in schema app, auth, migration from turfer_backup;
revoke usage on schema app, auth, ext, migration from turfer_backup;

-- The app of before knows no such column and keeps sessions as the library
-- does by itself.
alter table auth.session drop column "staySignedIn";

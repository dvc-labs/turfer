-- The older rule has no word for less than a minute: such a duration becomes
-- unknown.
update app.segment set duration_s = null where duration_s = 0;
comment on column app.segment.duration_s is null;
alter table app.segment drop constraint segment_duration_s_check;
alter table app.segment add constraint segment_duration_s_check check (duration_s > 0);

-- A timetable gives 0 minutes for two stops less than a minute apart. That is
-- a duration one knows, so it is kept as 0; null stays unknown.
alter table app.segment drop constraint segment_duration_s_check;
alter table app.segment add constraint segment_duration_s_check check (duration_s >= 0);
comment on column app.segment.duration_s is
  'Seconds, from the timetable. 0 is less than a minute, as the timetable gives it (0 to 59 seconds); null is unknown. Never estimated.';

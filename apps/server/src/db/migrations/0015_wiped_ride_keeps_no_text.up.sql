-- A wiped ride keeps nothing a Turfer wrote in it: the app clears the note and
-- the number of the vehicle when it wipes a ride (review of phase 3), and the
-- rides wiped before this get the same here. What the database needs for its
-- rules (the day, the line, the stops, the route a ride took) stays, but no
-- device gets it again: /v1/changes gives a wiped row only as its tombstone.
-- The stamp moves each version on, so every device hears of the tombstone
-- once more.
update app.ride set note = null, vehicle_number = null
  where deleted_at is not null and (note is not null or vehicle_number is not null);

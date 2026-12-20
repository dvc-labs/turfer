-- Removes the passes of one's own: a wallet item names a product again.
update app.ride set wallet_item_id = null
  where wallet_item_id in (select id from app.wallet_item where product_kind = 'own');
delete from app.wallet_item where product_kind = 'own';
alter table app.wallet_item drop constraint wallet_item_own_complete;
alter table app.wallet_item drop constraint wallet_item_own_has_no_product;
alter table app.wallet_item drop column minimum_rides;
alter table app.wallet_item drop column end_date;
alter table app.wallet_item drop column price_cents;
alter table app.wallet_item drop column name;
alter table app.wallet_item alter column product_id set not null;

drop index app.ride_departure_key;
alter table app.ride drop constraint ride_first_day_check;
alter table app.ride drop constraint ride_note_size_check;
alter table app.ride drop column vehicle_number;
comment on column app.segment.distance_m is null;
comment on column app.ride.distance_m is null;
alter table app.ride drop constraint ride_distance_has_source;
alter table app.ride drop column distance_source;

alter table app.line drop column operator;
alter table app.line drop column mode;

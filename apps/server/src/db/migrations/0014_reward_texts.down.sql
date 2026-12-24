-- Back to rewards without texts. The start content goes; a reward that was
-- earned meanwhile keeps this from running, which is meant: Turfs are never
-- taken away by a migration.
delete from app.reward where code in ('first_stop', 'five_rides', 'minimum_goal', 'smarter_than_singles', 'paid_back',
  'bonus_ride', 'two_lines', 'double_day', 'weekend_ride', 'long_ride', 'transfer');
alter table app.reward alter column turfs set not null;
alter table app.reward drop constraint reward_rule_has_type;
alter table app.reward drop column sort_order;
alter table app.reward drop column explanation;
alter table app.reward drop column name;
drop domain app.translated;

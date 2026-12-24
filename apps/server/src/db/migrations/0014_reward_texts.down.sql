-- Back to rewards without texts. Only the start content of 0014 goes. A
-- start reward is known by its code and by having no Turfs: a reward that
-- was there before always has them (0006 required it), so it stays, also
-- under the same code, and a name the admin changed changes nothing. A
-- reward that 0014 switched off gets its old rule back and is on again if it
-- was. A start reward that was earned meanwhile keeps this from running,
-- which is meant: Turfs are never taken away by a migration.
delete from app.reward where turfs is null and code in ('first_stop', 'five_rides', 'minimum_goal',
  'smarter_than_singles', 'paid_back', 'bonus_ride', 'two_lines', 'double_day', 'weekend_ride', 'long_ride', 'transfer');
alter table app.reward drop constraint reward_rule_has_type;
update app.reward set rule = rule -> 'was', active = (rule ->> 'was_active')::boolean
  where rule ->> 'type' = 'unknown' and rule ? 'was' and rule ? 'was_active';
alter table app.reward alter column turfs set not null;
alter table app.reward drop column sort_order;
alter table app.reward drop column explanation;
alter table app.reward drop column name;
drop domain app.translated;

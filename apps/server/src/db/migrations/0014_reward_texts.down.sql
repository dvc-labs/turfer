-- Back to rewards without texts. Only the start content of 0014 goes: a
-- start reward is known by its code and its Dutch name, so a reward that was
-- there before under the same code stays. A reward that 0014 switched off
-- gets its old rule back and is on again if it was. A start reward that was
-- earned meanwhile keeps this from running, which is meant: Turfs are never
-- taken away by a migration.
delete from app.reward where (code, name ->> 'nl') in (
  ('first_stop', 'Eerste halte'), ('five_rides', 'Vijf ritten'), ('minimum_goal', 'Minimumdoel'),
  ('smarter_than_singles', 'Slimmer dan losse tickets'), ('paid_back', 'Terugverdiend'), ('bonus_ride', 'Bonusrit'),
  ('two_lines', 'Twee lijnen'), ('double_day', 'Dubbele dag'), ('weekend_ride', 'Weekendrit'),
  ('long_ride', 'Rit van 30 min'), ('transfer', 'Overstapper'));
alter table app.reward drop constraint reward_rule_has_type;
update app.reward set rule = rule -> 'was', active = (rule ->> 'was_active')::boolean
  where rule ->> 'type' = 'unknown' and rule ? 'was' and rule ? 'was_active';
alter table app.reward alter column turfs set not null;
alter table app.reward drop column sort_order;
alter table app.reward drop column explanation;
alter table app.reward drop column name;
drop domain app.translated;

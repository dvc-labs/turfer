-- Text that the admin writes per language, as one type for every table that
-- needs it: the rewards now, the FAQ, the notice banner and the tariffs later.
-- Dutch is always there; French, German and English may follow. The app
-- shows Dutch where a language has none (inLanguage in packages/core, with
-- the same rule as Translated there).
-- A check passes on unknown, and a missing key gives unknown: hence "is
-- true", so that a text without Dutch is refused. No text at all (null)
-- stays allowed here: the column says whether a text may be missing.
create domain app.translated as jsonb check (
  value is null or (
    jsonb_typeof(value) = 'object'
    and jsonb_typeof(value -> 'nl') = 'string'
    and (value - array['nl', 'fr', 'de', 'en']) = '{}'::jsonb
    and not jsonb_path_exists(value, '$.* ? (@.type() != "string" || @ == "")')
  ) is true
);

-- A reward gets its name and explanation from here, not from the translation
-- files as 0006 planned: the admin adds rewards without code (step 6.10).
-- A reward that is already there keeps its id and rule; it gets its code as
-- its Dutch name and an order after the start content, before the columns
-- become required.
alter table app.reward add column name app.translated;
alter table app.reward add column explanation app.translated;
alter table app.reward add column sort_order smallint;
update app.reward set name = jsonb_build_object('nl', code),
  sort_order = 100 + numbered.n
  from (select id, row_number() over (order by created_at, code) as n from app.reward) as numbered
  where numbered.id = app.reward.id;
alter table app.reward alter column name set not null;
alter table app.reward alter column sort_order set not null;
-- The condition is one rule type with its parameters (RewardRule in
-- packages/core). The database keeps at least that it names a type. 0006
-- took any JSON: a rule that names no type is one Turfer cannot read, so
-- such a reward is switched off, with its old rule and whether it was on
-- kept inside, so the way back can restore it. It keeps its id, so whoever
-- earned it keeps that.
update app.reward set active = false, rule = jsonb_build_object('type', 'unknown', 'was', rule, 'was_active', active)
  where not ((jsonb_typeof(rule) = 'object' and jsonb_typeof(rule -> 'type') = 'string') is true);
alter table app.reward add constraint reward_rule_has_type
  check ((jsonb_typeof(rule) = 'object' and jsonb_typeof(rule -> 'type') = 'string') is true);
-- The Turfs of a reward are chosen by the admin; until then a reward has
-- none and books nothing. Never a number made up here.
alter table app.reward alter column turfs drop not null;

-- The eleven rewards of the artefact, as start content. A reward that is
-- already there under the same code stays as it is.
insert into app.reward (code, name, rule, sort_order) values
  ('first_stop', '{"nl": "Eerste halte"}', '{"type": "ride_count", "rides": 1}', 1),
  ('five_rides', '{"nl": "Vijf ritten"}', '{"type": "ride_count", "rides": 5}', 2),
  ('minimum_goal', '{"nl": "Minimumdoel"}', '{"type": "pass_milestone", "milestone": "minimum"}', 3),
  ('smarter_than_singles', '{"nl": "Slimmer dan losse tickets"}', '{"type": "pass_milestone", "milestone": "cheaper_than_single"}', 4),
  ('paid_back', '{"nl": "Terugverdiend"}', '{"type": "pass_milestone", "milestone": "paid_back"}', 5),
  ('bonus_ride', '{"nl": "Bonusrit"}', '{"type": "pass_milestone", "milestone": "bonus"}', 6),
  ('two_lines', '{"nl": "Twee lijnen"}', '{"type": "distinct_lines", "lines": 2}', 7),
  ('double_day', '{"nl": "Dubbele dag"}', '{"type": "rides_one_day", "rides": 2}', 8),
  ('weekend_ride', '{"nl": "Weekendrit"}', '{"type": "weekend_ride"}', 9),
  ('long_ride', '{"nl": "Rit van 30 min"}', '{"type": "ride_minutes", "minutes": 30}', 10),
  ('transfer', '{"nl": "Overstapper"}', '{"type": "transfer", "within_minutes": 60}', 11)
  on conflict (code) do nothing;

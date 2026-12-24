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
alter table app.reward add column name app.translated not null;
alter table app.reward add column explanation app.translated;
alter table app.reward add column sort_order smallint not null;
-- The condition is one rule type with its parameters (RewardRule in
-- packages/core). The database keeps at least that it names a type.
alter table app.reward add constraint reward_rule_has_type
  check ((jsonb_typeof(rule) = 'object' and jsonb_typeof(rule -> 'type') = 'string') is true);
-- The Turfs of a reward are chosen by the admin; until then a reward has
-- none and books nothing. Never a number made up here.
alter table app.reward alter column turfs drop not null;

-- The eleven rewards of the artefact, as start content.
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
  ('transfer', '{"nl": "Overstapper"}', '{"type": "transfer", "within_minutes": 60}', 11);

// The condition of a reward in words, from its rule type and parameters: the
// number comes from the rule, so it always fits, also when the admin changes
// it. The name and explanation of a reward come from the database.
import type { RewardRule } from "@turfer/core";
import type { Translator } from "@turfer/i18n";

type T = Translator["t"];

export function conditionText(t: T, rule: RewardRule): string {
  switch (rule.type) {
    case "ride_count":
      return rule.rides === 1 ? t("reward.rule.ride_count.one") : t("reward.rule.ride_count.other", { count: rule.rides });
    case "distinct_lines":
      return rule.lines === 1 ? t("reward.rule.distinct_lines.one") : t("reward.rule.distinct_lines.other", { count: rule.lines });
    case "rides_one_day":
      return rule.rides === 1 ? t("reward.rule.rides_one_day.one") : t("reward.rule.rides_one_day.other", { count: rule.rides });
    case "weekend_ride":
      return t("reward.rule.weekend_ride");
    case "ride_minutes":
      return t("reward.rule.ride_minutes", { minutes: rule.minutes });
    case "transfer":
      return t("reward.rule.transfer", { minutes: rule.within_minutes });
    case "pass_milestone":
      return t(`reward.rule.pass_milestone.${rule.milestone}`);
  }
}

// The condition of a reward in words, from its rule type and parameters: the
// number comes from the rule, so it always fits, also when the admin changes
// it. The name and explanation of a reward come from the database.
import type { RewardProgress, RewardRule } from "@turfer/core";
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

// How far a reward is, in words: the short figure beside its name ("3 van
// 5", "20 van 30 min", or "Behaald"), and the line under its condition once
// tapped (what is left). Where there is no honest figure, the reason stands
// in the place of the bar ("Nog geen pas") and says more under it.
export interface ProgressWords {
  value: string;
  reason?: string;
  left: string | null;
}

export function progressWords(t: T, rule: RewardRule, progress: RewardProgress, earned: boolean): ProgressWords {
  if ("missing" in progress) return { value: "", reason: t(`reward.missing.${progress.missing}`), left: t(`reward.missingDetail.${progress.missing}`) };
  if (earned) return { value: t("reward.progress.earned"), left: null };
  const { done, needed } = progress;
  const left = needed - done;
  const value = t(rule.type === "ride_minutes" ? "reward.progress.minutes" : "reward.progress.of", { done, needed });
  const one = left === 1;
  switch (rule.type) {
    case "ride_count":
      return { value, left: one ? t("reward.left.ride_count.one") : t("reward.left.ride_count.other", { count: left }) };
    case "distinct_lines":
      return { value, left: one ? t("reward.left.distinct_lines.one") : t("reward.left.distinct_lines.other", { count: left }) };
    case "rides_one_day":
      return { value, left: t("reward.left.rides_one_day", { best: done, needed }) };
    case "weekend_ride":
      return { value, left: t("reward.left.weekend_ride") };
    case "ride_minutes":
      return { value, left: done === 0 ? t("reward.left.ride_minutes_none") : t("reward.left.ride_minutes", { longest: done }) };
    case "transfer":
      return { value, left: t("reward.left.transfer", { minutes: rule.within_minutes }) };
    case "pass_milestone":
      return { value, left: one ? t(`reward.left.pass_milestone.${rule.milestone}.one`) : t(`reward.left.pass_milestone.${rule.milestone}.other`, { count: left }) };
  }
}

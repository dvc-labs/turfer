// What the payback screen says of a pass, in words: the title and the line
// under it for each stage, and the four tiles. The figures come exactly from
// packages/core (payback); this only rounds and words them, as the artefact
// did, with money first (Beslissingen, 2026-12-20).
import { type Locale, type PassTerms, type Payback, type PaybackMilestone, milestoneBetween, passState } from "@turfer/core";
import type { Book, Shared } from "./api.ts";
import { type Translator, formatMoney } from "@turfer/i18n";

type T = Translator["t"];

const ridesText = (t: T, count: number) => (count === 1 ? t("payback.rides.one", { count }) : t("payback.rides.other", { count }));

export function stageText(t: T, locale: Locale, view: Payback): { title: string; sub: string } {
  const { stage } = view;
  switch (stage.kind) {
    case "start":
      return { title: t("payback.stage.start"), sub: t("payback.sub.start") };
    case "to_minimum":
      return {
        title: t("payback.stage.to_minimum", { rides: view.rides, minimum: view.minimum }),
        sub: stage.ridesLeft === 1 ? t("payback.sub.toMinimum.one", { count: 1 }) : t("payback.sub.toMinimum.other", { count: stage.ridesLeft }),
      };
    case "minimum_reached":
      return {
        title: t("payback.stage.minimum_reached"),
        sub:
          stage.ridesToBreakEven === null
            ? t("payback.sub.neverCard")
            : stage.ridesToSingle !== null
              ? t("payback.sub.singleAndCard", { single: ridesText(t, stage.ridesToSingle), card: ridesText(t, stage.ridesToBreakEven) })
              : t("payback.sub.toCard", { rides: ridesText(t, stage.ridesToBreakEven) }),
      };
    case "cheaper_than_single":
      return {
        title: t("payback.stage.cheaper_than_single"),
        sub: stage.ridesToBreakEven === null ? t("payback.sub.neverCard") : t("payback.sub.cheaper", { rides: ridesText(t, stage.ridesToBreakEven) }),
      };
    case "paid_back":
      return { title: t("payback.stage.paid_back"), sub: t("payback.sub.paidBack") };
    case "bonus": {
      const bonus = stage.bonusRides === 1 ? t("payback.sub.bonusRides.one", { count: 1 }) : t("payback.sub.bonusRides.other", { count: stage.bonusRides });
      return { title: t("payback.stage.bonus"), sub: t("payback.sub.bonus", { rides: bonus, money: formatMoney(stage.profitCents, locale) }) };
    }
  }
}

export interface PaybackTile {
  label: string;
  value: string;
  of?: string;
  detail?: string;
  good?: boolean;
  // From 0 to 1: how much of the price the rides are worth.
  progress?: number;
}

const oneDecimal = (value: number, locale: Locale) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);

export function daysTile(t: T, locale: Locale, view: Pick<Payback, "period" | "breakEven">): PaybackTile {
  const label = t("payback.tile.days");
  const { period } = view;
  switch (period.state) {
    case "upcoming":
      return {
        label,
        value: t("payback.tile.start"),
        detail: period.daysToStart === 1 ? t("payback.tile.startIn.one", { count: 1 }) : t("payback.tile.startIn.other", { count: period.daysToStart }),
      };
    case "ended":
      return { label, value: "0", detail: t("payback.tile.ended") };
    case "running":
      return {
        label,
        value: String(period.daysLeft),
        ...(view.breakEven === null
          ? {}
          : period.ridesPerWeek === null
            ? { detail: t("payback.tile.reached") }
            : { detail: t("payback.tile.perWeek", { breakEven: view.breakEven, perWeek: oneDecimal(period.ridesPerWeek, locale) }) }),
      };
  }
}

// terms: the price of a single ticket for the rides still to come, as the
// artefact named it beside the price per ride.
export function paybackTiles(t: T, locale: Locale, view: Payback, terms: Pick<PassTerms, "single_cents">): PaybackTile[] {
  const money = (cents: number) => formatMoney(cents, locale);
  return [
    {
      label: t("payback.tile.rides"),
      value: String(view.rides),
      ...(view.breakEven === null
        ? { detail: t("payback.tile.ridesMinimum", { minimum: view.minimum }) }
        : { of: `/ ${String(view.breakEven)}`, detail: t("payback.tile.ridesDetail", { minimum: view.minimum, breakEven: view.breakEven }) }),
    },
    {
      label: t("payback.tile.paidBack"),
      value: money(view.valueCents),
      detail: view.singleShown
        ? t("payback.tile.paidBackSingle", { price: money(view.priceCents), single: money(view.singleValueCents) })
        : t("payback.tile.paidBackDetail", { price: money(view.priceCents) }),
      progress: view.priceCents > 0 ? Math.min(1, view.valueCents / view.priceCents) : 1,
    },
    {
      label: t("payback.tile.perRide"),
      value: view.costPerRideCents === null ? t("stats.value.none") : money(view.costPerRideCents),
      good: view.beatsRideCard,
      detail: view.singleShown
        ? t("payback.tile.perRideSingle", { card: money(view.rideCardUnitCents), single: money(terms.single_cents) })
        : t("payback.tile.perRideDetail", { card: money(view.rideCardUnitCents) }),
    },
    daysTile(t, locale, view),
  ];
}

// The milestone a ride that was just kept brought its pass to, if any: the
// pass before the ride against the pass now, each weighed on its own at the
// prices of the days of its rides. Without prices, or without the shared
// data, none.
export function milestoneOf(
  shared: Shared | null,
  passId: string | null,
  before: Pick<Book, "rides">,
  after: Pick<Book, "rides" | "wallet" | "ageGroups">,
  today: string,
): { milestone: PaybackMilestone; view: Payback; terms: PassTerms } | null {
  const pass = after.wallet.find((item) => item.id === passId);
  if (!shared || !pass) return null;
  const was = passState(pass, before.rides, shared.tariffs, after.ageGroups, today);
  const is = passState(pass, after.rides, shared.tariffs, after.ageGroups, today);
  if (is.kind !== "priced") return null;
  const milestone = milestoneBetween(was.progress, is.progress);
  return milestone ? { milestone, view: is.payback, terms: is.terms } : null;
}

// The words of the cheer, as in the artefact.
export function cheerText(t: T, locale: Locale, { milestone, view, terms }: NonNullable<ReturnType<typeof milestoneOf>>): string {
  switch (milestone) {
    case "paid_back":
      return t("payback.cheer.paid_back");
    case "minimum":
      return t("payback.cheer.minimum", { minimum: view.minimum });
    // Against a free ride card the pass never wins: no rides to go.
    case "cheaper_than_single":
      return view.breakEven === null
        ? t("payback.cheer.cheaper_than_single_only", { single: formatMoney(terms.single_cents, locale) })
        : t("payback.cheer.cheaper_than_single", {
            single: formatMoney(terms.single_cents, locale),
            rides: ridesText(t, view.breakEven - view.rides),
          });
  }
}

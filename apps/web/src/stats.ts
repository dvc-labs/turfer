// The statistics at /app/stats: the tiles, as modules in a fixed order, the
// rides per line, how often each line ran late, the stops visited most, and
// the rewards. Over every ride of the account; the figures come from
// packages/core, the screen only rounds and words them.
import { inLanguage, inRewardOrder, passState, punctuality, rewardEarned, rewardProgress, rideStatistics } from "@turfer/core";
import { stopAddress } from "./addresses.ts";
import { type Book, type Shared, failureOf, readBoth } from "./api.ts";
import type { App, Still } from "./app.ts";
import { bars } from "./components/bars.ts";
import { card } from "./components/card.ts";
import { emptyState } from "./components/empty-state.ts";
import { lineBadge } from "./components/line-badge.ts";
import { loadingState } from "./components/loading-state.ts";
import { renderPage } from "./components/page.ts";
import { progressList } from "./components/progress-list.ts";
import { ranking } from "./components/ranking.ts";
import { columns, link, sign, text } from "./components/text.ts";
import { tile, tileGrid } from "./components/tile.ts";
import { outcomeOf } from "./outcome.ts";
import { conditionText, progressWords } from "./reward-text.ts";
import { ridesAddress } from "./rides.ts";
import { type TileFacts, statTiles } from "./stat-tiles.ts";

export { statsAddress } from "./addresses.ts";

export async function showStats(app: App, still: Still): Promise<void> {
  const { t, client } = app;
  await app.session.open(still, async (frame) => {
    document.title = t("stats.title");
    const page = (content: Node[]) => renderPage(t, { title: { text: t("stats.heading"), label: t("rides.heading") }, back: ridesAddress, content, ...frame });
    page([loadingState(t("stats.loading"))]);
    let shared: Shared;
    try {
      [, shared] = await readBoth(client.load(), client.shared());
    } catch (error) {
      if (!still()) return;
      // Nobody is signed in any more: sign-in, not a screen that cannot load.
      if (failureOf(error) === "unauthenticated") app.session.expired();
      else page([text(t(outcomeOf(failureOf(error)) === "updated" ? "app.outdated" : "stats.unreachable"))]);
      return;
    }
    if (still()) page(draw(app, client.book(), shared));
  });
}

function draw(app: App, book: Book, shared: Shared): Node[] {
  const { t, locale } = app;
  const rides = book.rides;
  const lineOf = (id: string) => book.lines.find((line) => line.id === id);
  const lineName = (id: string) => lineOf(id)?.public_number ?? t("rides.unknown");
  const stopName = (id: string) => book.stops.find((stop) => stop.id === id)?.name ?? t("rides.unknown");
  const badgeOf = (id: string) => lineBadge({ line: lineName(id), name: t("rides.line", { line: lineName(id) }), colour: book.colours.get(id) });

  const rewards = rewardList(app, book, shared);
  if (rides.length === 0) return [emptyState({ title: t("stats.empty.title"), text: t("stats.empty.text") }), rewards];

  const stats = rideStatistics(rides);
  const facts: TileFacts = {
    t,
    locale,
    stats,
    lineName,
    lineMode: (id) => lineOf(id)?.mode,
    rideStops: (id) => {
      const ride = rides.find((candidate) => candidate.id === id);
      return ride ? { from: stopName(ride.from_stop_id), to: stopName(ride.to_stop_id) } : null;
    },
  };
  const tiles = tileGrid(
    statTiles.map((module) => {
      const { value, detail } = module.show(facts);
      return tile({
        label: t(module.label),
        value,
        ...(detail === undefined ? {} : { detail: typeof detail === "string" ? detail : [`${detail.from} `, sign("→", t("rides.to")), ` ${detail.to}`] }),
      });
    }),
  );

  const top = stats.lines.slice(0, 5);
  const lines = top.length
    ? bars({
        label: t("stats.lines"),
        rows: top.map((line) => ({ lead: badgeOf(line.lineId), value: line.rides, max: top[0]?.rides ?? 0, text: t("stats.detail.times", { count: line.rides }) })),
      })
    : text(t("stats.noLines"), { soft: true });
  const late = punctuality(stats).slice(0, 6);
  const onTime = late.length
    ? bars({
        label: t("stats.punctuality"),
        tone: "late",
        rows: late.map((line) => ({ lead: badgeOf(line.lineId), value: line.late, max: line.delayKnown, text: t("stats.lateOf", { late: line.late, known: line.delayKnown }) })),
      })
    : text(t("stats.noPunctuality"), { soft: true });
  const stops = stats.stops.slice(0, 5);
  // A ranking: the place, the stop and how often, on one line; the stop
  // opens its own screen.
  const visited = stops.length
    ? ranking({
        label: t("stats.stops"),
        rows: stops.map((stop) => ({
          name: link({ label: stopName(stop.stopId), href: `${stopAddress}?id=${stop.stopId}` }),
          value: t("stats.detail.times", { count: stop.visits }),
        })),
      })
    : text(t("stats.noStops"), { soft: true });

  return [
    tiles,
    columns([card({ title: t("stats.lines"), children: [lines] }), card({ title: t("stats.punctuality"), children: [onTime] })]),
    columns([card({ title: t("stats.stops"), children: [visited] }), rewards]),
  ];
}

// The rewards of Turfer as one list that scrolls in its card: each with how
// far it is, from its rule and the rides and passes of the account; the
// earned first, then from the nearest to the farthest, and last those
// without an honest figure, with the reason. A tap shows its condition and
// what is left under it.
function rewardList(app: App, book: Book, shared: Shared): HTMLElement {
  const { t, locale } = app;
  const passes = book.wallet.map((pass) => {
    const state = passState(pass, book.rides, shared.tariffs, book.ageGroups, app.today());
    return { ...state.progress, priced: state.kind === "priced" };
  });
  const facts = { rides: book.rides, passes };
  const shown = inRewardOrder(
    shared.rewards.map((reward) => ({ reward, earned: rewardEarned(reward.rule, facts), progress: rewardProgress(reward.rule, facts) })),
    (one) => one.progress,
  );
  const earned = shown.filter((one) => one.earned).length;
  return card({
    title: t("stats.rewards"),
    count: t("stats.rewardsCount", { earned, total: shown.length }),
    children: [
      progressList({
        label: t("stats.rewards"),
        items: shown.map(({ reward, earned: has, progress }) => {
          const words = progressWords(t, reward.rule, progress, has);
          const condition = [conditionText(t, reward.rule), reward.explanation && inLanguage(reward.explanation, locale)].filter(Boolean).join(" · ");
          return {
            label: inLanguage(reward.name, locale),
            value: words.value,
            reached: has,
            progress: "done" in progress ? (has ? 1 : progress.done / progress.needed) : null,
            ...(words.reason === undefined ? {} : { reason: words.reason }),
            detail: [condition, ...(words.left === null ? [] : [words.left])],
          };
        }),
      }),
    ],
  });
}

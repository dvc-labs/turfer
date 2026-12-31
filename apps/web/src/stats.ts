// The statistics at /app/stats: the tiles, as modules in a fixed order, the
// rides per line, how often each line ran late, the stops visited most, and
// the rewards. Over every ride of the account; the figures come from
// packages/core, the screen only rounds and words them.
import { inLanguage, inRewardOrder, passState, punctuality, rewardEarned, rewardProgress } from "@turfer/core";
import { stopAddress } from "./addresses.ts";
import { type Book, type Shared, readBoth } from "./api.ts";
import type { App, Still } from "./app.ts";
import { lineBadgeOf, stopNameOf } from "./book-text.ts";
import { bars } from "./components/bars.ts";
import { card } from "./components/card.ts";
import { emptyState } from "./components/empty-state.ts";
import { renderPage } from "./components/page.ts";
import { openGoal, progressList } from "./components/progress-list.ts";
import { ranking } from "./components/ranking.ts";
import { columns, link, region, text } from "./components/text.ts";
import { tileGrid } from "./components/tile.ts";
import { controlsIn, keepingFocus } from "./components/list.ts";
import { followBook, loadScreen } from "./load-screen.ts";
import { conditionText, progressWords } from "./reward-text.ts";
import { ridesAddress } from "./rides.ts";
import { statTile, statTiles, tileFacts } from "./stat-tiles.ts";

export { statsAddress } from "./addresses.ts";

export async function showStats(app: App, still: Still): Promise<void> {
  const { t, client } = app;
  await app.session.open(still, async (frame) => {
    document.title = t("stats.title");
    const page = (content: Node[]) => renderPage(t, { title: { text: t("stats.heading"), label: t("rides.heading") }, back: ridesAddress, content, ...frame });
    const read = await loadScreen(app, still, { read: () => readBoth(client.load(), client.shared()), page, waiting: "stats.loading", unreachable: "stats.unreachable" });
    if (!read) return;
    const shared = read.value[1];
    const content = region([]);
    page([content.root]);
    // A write of another screen may end while this one is on show, such as a
    // ride kept in a form that was left before its answer came: the figures
    // follow the book (found in a review of the whole code), and the keyboard
    // stays where it was.
    // The reward that is open stays open, by its id.
    const show = () => keepingFocus(() => controlsIn(content.root), () => content.show(draw(app, client.book(), shared, openGoal(content.root))), { within: content.root });
    followBook(client, still, show);
    content.show(draw(app, client.book(), shared));
  });
}

function draw(app: App, book: Book, shared: Shared, open: string | null = null): Node[] {
  const { t } = app;
  const rides = book.rides;
  const stopName = (id: string) => stopNameOf(t, book, id);
  const badgeOf = (id: string) => lineBadgeOf(t, book, id);

  const rewards = rewardList(app, book, shared, open);
  if (rides.length === 0) return [emptyState({ title: t("stats.empty.title"), text: t("stats.empty.text") }), rewards];

  const facts = tileFacts(app, book, rides);
  const { stats } = facts;
  const tiles = tileGrid(statTiles.map((module) => statTile(module, facts)));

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

  // The four cards in two pairs: side by side where both pairs fit, on a
  // wide screen, under the tiles edge on edge; two by two below that, never
  // three and one (wish (d), Beslissingen 2026-12-30).
  return [
    tiles,
    columns(
      [
        columns([card({ title: t("stats.lines"), children: [lines] }), card({ title: t("stats.punctuality"), children: [onTime] })], { size: "narrow" }),
        columns([card({ title: t("stats.stops"), children: [visited] }), rewards], { size: "narrow" }),
      ],
      { size: "pairs" },
    ),
  ];
}

// The rewards of Turfer as one list that scrolls in its card: each with how
// far it is, from its rule and the rides and passes of the account; the
// earned first, then from the nearest to the farthest, and last those
// without an honest figure, with the reason. A tap shows its condition and
// what is left under it.
function rewardList(app: App, book: Book, shared: Shared, open: string | null): HTMLElement {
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
        open,
        items: shown.map(({ reward, earned: has, progress }) => {
          const words = progressWords(t, reward.rule, progress, has);
          const condition = [conditionText(t, reward.rule), reward.explanation && inLanguage(reward.explanation, locale)].filter(Boolean).join(" · ");
          return {
            key: reward.id,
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

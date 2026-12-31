// The payback screen at /app/payback: for a pass in the wallet, how far it
// is on its way to paying for itself, as the hero of the artefact: the stage
// in words, the line with a stop per ride and the bus, and four tiles. Each
// ride counts at the tariff of its own day; without an age group or a
// tariff there is no amount, never a guess. ?id= names the pass; without it,
// the pass that runs today, else the latest.
import { type PassState, type Ride, type WalletItem, passPeriod, passState } from "@turfer/core";
import { formatDay, formatMoney } from "@turfer/i18n";
import { paybackAddress } from "./addresses.ts";
import { type Book, type Shared, readBoth } from "./api.ts";
import type { App, Still } from "./app.ts";
import { keepRides, lastRides } from "./bus-stop.ts";
import { card } from "./components/card.ts";
import { emptyState } from "./components/empty-state.ts";
import { renderPage } from "./components/page.ts";
import { routeLine } from "./components/route-line.ts";
import { select } from "./components/select.ts";
import { hint, region, text } from "./components/text.ts";
import { tile, tileGrid } from "./components/tile.ts";
import { controlsIn, keepingFocus } from "./components/list.ts";
import { followBook, loadScreen } from "./load-screen.ts";
import { daysTile, paybackTiles, stageText } from "./payback-text.ts";
import { ridesText } from "./ride-text.ts";
import { ridesAddress } from "./rides.ts";

export { paybackAddress } from "./addresses.ts";

export async function showPayback(app: App, still: Still): Promise<void> {
  const { t, client } = app;
  await app.session.open(still, async (frame) => {
    document.title = t("payback.title");
    const page = (content: Node[], subtitle?: string) =>
      renderPage(t, {
        title: { text: t("payback.heading"), label: t("rides.heading"), ...(subtitle ? { subtitle } : {}) },
        back: ridesAddress,
        content,
        ...frame,
      });
    const read = await loadScreen(app, still, { read: () => readBoth(client.load(), client.shared()), page, waiting: "payback.loading", unreachable: "payback.unreachable" });
    if (!read) return;
    const shared = read.value[1];
    const book = client.book();
    const pass = chosenPass(book.wallet, new URLSearchParams(app.search()).get("id"), app.today());
    if (!pass) {
      page([emptyState({ title: t("payback.none.title"), text: t("payback.none.text") })]);
      return;
    }
    const subtitle = t("payback.period", {
      from: formatDay(pass.first_day, app.locale),
      to: formatDay(pass.last_day, app.locale),
      price: formatMoney(pass.price_cents, app.locale),
    });
    const content = region([]);
    page([picker(app, still, book, pass), content.root].filter((node) => node !== null), `${pass.name} · ${subtitle}`);
    // A write of another screen may end while this one is on show, such as a
    // ride kept in a form that was left before its answer came: the payback
    // follows the book (found in a review of the whole code), and the
    // keyboard stays where it was. The pass stays the one on show, and so
    // does the list of passes, open or not: drawn anew, it closed under the
    // keyboard (CodeRabbit on the repair).
    const show = () => content.show(draw(app, client.book(), shared, client.book().wallet.find((item) => item.id === pass.id) ?? pass));
    followBook(client, still, () => keepingFocus(() => controlsIn(content.root), show, { within: content.root }));
    content.show(draw(app, book, shared, pass));
  });
}

// The list of passes, where there is more than one.
function picker(app: App, still: Still, book: Book, pass: WalletItem): HTMLElement | null {
  if (book.wallet.length < 2) return null;
  return select({
    label: app.t("payback.pass"),
    name: "pass",
    options: book.wallet.map((item) => ({ value: item.id, label: item.name })),
    value: pass.id,
    // Only while this screen is on show: the list, left open when the
    // visitor went Back, closes once the next screen takes the focus, and
    // its pick went over that step (Codex on the repair).
    onPicked: (id) => {
      if (still()) app.go(`${paybackAddress}?id=${id}`, { replace: true });
    },
  }).root;
}

// The pass named in the address, else the one that runs today, else the
// one that starts last.
function chosenPass(wallet: readonly WalletItem[], id: string | null, today: string): WalletItem | undefined {
  return (
    wallet.find((pass) => pass.id === id) ??
    wallet.find((pass) => pass.first_day <= today && today <= pass.last_day) ??
    [...wallet].sort((a, b) => b.first_day.localeCompare(a.first_day))[0]
  );
}

function draw(app: App, book: Book, shared: Shared, pass: WalletItem): Node[] {
  const state = passState(pass, book.rides, shared.tariffs, book.ageGroups, app.today());
  return state.kind === "priced" ? priced(app, state, pass) : unpriced(app, state, pass);
}

function priced(app: App, state: Extract<PassState<Ride>, { kind: "priced" }>, pass: WalletItem): Node[] {
  const { t, locale } = app;
  const view = state.payback;
  // The bus drives on from where it stood at the last visit, in this
  // browser, and stands there next time.
  const from = lastRides(pass.id);
  keepRides(pass.id, view.rides);
  const { title, sub } = stageText(t, locale, view);
  const marks = [
    { at: view.minimum, label: t("payback.mark.minimum") },
    ...(view.breakEven !== null && view.breakEven <= view.routeStops ? [{ at: view.breakEven, label: t("payback.mark.paidBack") }] : []),
  ];
  const tiles = paybackTiles(t, locale, view, state.terms);
  return [
    card({
      title,
      // What it counts, beside the stage: "39 ritten" (Beslissingen 2026-12-30).
      count: ridesText(t, view.rides),
      children: [
        text(sub),
        routeLine({
          stops: view.routeStops,
          reached: view.rides,
          ...(from === undefined ? {} : { from }),
          marks,
          summary: t("payback.route", { rides: Math.min(view.rides, view.routeStops), stops: view.routeStops }),
        }),
        hint(
          view.breakEven === null
            ? t("payback.legendMinimum", { minimum: view.minimum })
            : t("payback.legend", { minimum: view.minimum, breakEven: view.breakEven }),
        ),
      ],
    }),
    tileGrid(
      tiles.map((shown) =>
        tile({
          label: shown.label,
          value: shown.value,
          ...(shown.of ? { of: shown.of } : {}),
          ...(shown.detail ? { detail: shown.detail } : {}),
          ...(shown.good ? { tone: "good" as const } : {}),
          ...(shown.progress === undefined ? {} : { progress: { value: shown.progress, label: shown.label } }),
        }),
      ),
    ),
  ];
}

// Without prices: what is missing, the rides against the minimum and the
// days, and nothing that needs money.
function unpriced(app: App, state: Extract<PassState<Ride>, { kind: "missing" }>, pass: WalletItem): Node[] {
  const { t, locale } = app;
  const days = daysTile(t, locale, { breakEven: null, period: passPeriod(pass, app.today(), null) });
  return [
    card({ title: t("payback.stage.noAmount"), count: ridesText(t, state.rides.length), children: [text(t(`payback.missing.${state.missing}`))] }),
    tileGrid([
      tile({ label: t("payback.tile.rides"), value: String(state.rides.length), detail: t("payback.tile.ridesMinimum", { minimum: pass.minimum_rides }) }),
      tile({ label: days.label, value: days.value, ...(days.detail ? { detail: days.detail } : {}) }),
    ]),
  ];
}

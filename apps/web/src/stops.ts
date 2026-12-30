// The stops at /app/stops: find a stop by part of its name, and see which
// lines stop there by the Turfer's own routes and rides, as "Halte zoeken" in
// the prototype. Each stop opens its own screen at /app/stops/stop?id=: the
// lines with their directions, the rides from and to it, and a new ride from
// there. Only to read: routes and stops are changed and wiped under the
// routes, so these screens never become a second place to edit them. Only
// what the Turfer typed counts, no data from elsewhere.
import { type Line, type Stop, Uuid, findStops, linesAtStops, nameKey, stopsAhead } from "@turfer/core";
import { stopAddress, stopsAddress } from "./addresses.ts";
import { failureOf } from "./api.ts";
import type { App, Still } from "./app.ts";
import { card } from "./components/card.ts";
import { field } from "./components/field.ts";
import { lineBadge } from "./components/line-badge.ts";
import { list, listRow } from "./components/list.ts";
import { loadingState } from "./components/loading-state.ts";
import { renderPage } from "./components/page.ts";
import { columns, hint, link, region, setHint, text } from "./components/text.ts";
import { showNotFound } from "./not-found.ts";
import { outcomeOf } from "./outcome.ts";
import { dayLead, factsLine, latestFirst, rideFacts, rideTitle, ridesText } from "./ride-text.ts";
import { newRideAddress, ridesAddress } from "./rides.ts";
import { routeOrder } from "./route-text.ts";

export { stopAddress, stopsAddress };

// The rides a screen of a stop shows: the newest. All are under the rides.
const ridesAtMost = 5;

// At most this many stops are shown for what is typed: more letters find
// the others, so a phone never scrolls through every stop.
const shownAtMost = 30;

export async function showStops(app: App, still: Still): Promise<void> {
  const { t, client } = app;
  await app.session.open(still, async (frame) => {
    document.title = t("stops.title");
    const page = (content: Node[]) => renderPage(t, { title: { text: t("stops.heading"), label: t("stops.label") }, back: ridesAddress, content, ...frame });
    page([loadingState(t("stops.loading"))]);
    try {
      await client.load();
    } catch (error) {
      if (!still()) return;
      // Nobody is signed in any more: sign-in, not a screen that cannot load.
      if (failureOf(error) === "unauthenticated") app.session.expired();
      else page([text(t(outcomeOf(failureOf(error)) === "updated" ? "app.outdated" : "stops.unreachable"))]);
      return;
    }
    if (!still()) return;
    page([draw(app, still)]);
  });
}

function draw(app: App, still: Still): HTMLElement {
  const { t, locale, client } = app;
  const search = field({ label: t("stops.search"), name: "stop_search", placeholder: t("stops.placeholder"), hint: t("stops.searchHint"), maxLength: 60, autocomplete: "off" });
  const said = hint("", { live: true });
  const found = region([]);
  const byName = (a: Stop, b: Stop) => a.name.localeCompare(b.name, locale) || (a.municipality ?? "").localeCompare(b.municipality ?? "", locale) || a.id.localeCompare(b.id);
  const byNumber = (a: Line, b: Line) => a.public_number.localeCompare(b.public_number, locale, { numeric: true }) || a.mode.localeCompare(b.mode) || a.id.localeCompare(b.id);

  // The stops that hold what is typed, each with the lines that stop there,
  // and a line that says how many there are. Drawn again on each key, and
  // when the book changes while the screen is on show.
  function show() {
    const book = client.book();
    const typed = search.input.value.trim();
    if (book.stops.length === 0) {
      setHint(said, t("stops.none"));
      return found.show([]);
    }
    const stops = findStops(book.stops, typed, byName);
    setHint(
      said,
      nameKey(typed) === ""
        ? t(book.stops.length === 1 ? "stops.known.one" : "stops.known.other", { count: book.stops.length })
        : stops.length === 0
          ? t("stops.notFound", { typed })
          : stops.length > shownAtMost
            ? t("stops.foundMany", { count: stops.length, shown: shownAtMost })
            : t(stops.length === 1 ? "stops.found.one" : "stops.found.other", { count: stops.length }),
    );
    const lines = linesAtStops(book.routes, book.rides);
    const badges = (stop: Stop) =>
      book.lines
        .filter((line) => lines.get(stop.id)?.has(line.id))
        .sort(byNumber)
        .map((line) => lineBadge({ line: line.public_number, name: t("routes.line", { line: line.public_number }), colour: book.colours.get(line.id) }));
    // The name opens the screen of the stop: the one thing to press.
    const row = (stop: Stop) => {
      const here = badges(stop);
      return listRow({
        title: [link({ label: stop.name, href: `${stopAddress}?id=${stop.id}` })],
        meta: [...(stop.municipality === null ? [] : [stop.municipality]), ...(here.length > 0 ? here : [t("stops.noLine")])],
      });
    };
    found.show(stops.length === 0 ? [] : [list({ label: t("stops.found.label"), items: stops.slice(0, shownAtMost).map(row) })]);
  }

  search.input.addEventListener("input", show);
  // A write of another screen may end while this one is on show, when it
  // was left before its answer came: the stops follow the book for as long
  // as the screen is on show. The search field stays as it is.
  const stopHearing = client.onChange(() => {
    if (still()) show();
    else stopHearing();
  });
  show();
  return card({ children: [search.root, said, found.root] });
}

export async function showStop(app: App, still: Still): Promise<void> {
  const { t, client } = app;
  await app.session.open(still, async (frame) => {
    document.title = t("stop.title");
    const page = (title: string, content: Node[], stop?: Stop) =>
      renderPage(t, {
        title: { text: title, label: t("stop.label") },
        back: stopsAddress,
        content,
        // A ride from here: the form opens with this stop at Van, by its
        // id, as a pick of the Turfer, never as something filled in.
        ...(stop ? { mainAction: { label: t("stop.newRide"), href: `${newRideAddress}?from=${stop.id}` } } : {}),
        ...frame,
      });
    page(t("stops.heading"), [loadingState(t("stops.loading"))]);
    try {
      await client.load();
    } catch (error) {
      if (!still()) return;
      if (failureOf(error) === "unauthenticated") app.session.expired();
      else page(t("stops.heading"), [text(t(outcomeOf(failureOf(error)) === "updated" ? "app.outdated" : "stops.unreachable"))]);
      return;
    }
    if (!still()) return;
    const id = Uuid.safeParse(new URLSearchParams(app.search()).get("id"));
    const stop = id.success ? client.book().stops.find((known) => known.id === id.data) : undefined;
    if (!stop) {
      showNotFound(t);
      return;
    }
    const content = region([]);
    page(stop.name, [content.root], stop);
    const show = () => content.show([drawStop(app, stop)]);
    // A ride kept after its form was left shows here while the screen is on
    // show, as in the list of stops.
    const stopHearing = client.onChange(() => {
      if (still()) show();
      else stopHearing();
    });
    show();
  });
}

function drawStop(app: App, stop: Stop): HTMLElement {
  const { t, locale, client } = app;
  const book = client.book();
  const name = (id: string) => book.stops.find((known) => known.id === id)?.name ?? t("rides.unknown");
  const badge = (line: Line) => lineBadge({ line: line.public_number, name: t("routes.line", { line: line.public_number }), colour: book.colours.get(line.id) });
  const byNumber = (a: Line, b: Line) => a.public_number.localeCompare(b.public_number, locale, { numeric: true }) || a.mode.localeCompare(b.mode) || a.id.localeCompare(b.id);

  // Each line that stops here, with each direction of its routes and the
  // stop after this one (stopsAhead, as the ride form offers them). A line
  // that only rides know has no direction to tell.
  const here = linesAtStops(book.routes, book.rides).get(stop.id) ?? new Set<string>();
  const lineRows = book.lines
    .filter((line) => here.has(line.id))
    .sort(byNumber)
    .flatMap((line) => {
      const routes = book.routes.filter((route) => route.line_id === line.id).sort(routeOrder(book, locale));
      const onRoute = routes.some((route) => route.stop_ids.includes(stop.id));
      const ways = stopsAhead(routes, line.id, stop.id);
      if (ways.length === 0) return [listRow({ title: [badge(line)], meta: t(onRoute ? "stop.noDirection" : "stop.onlyRides") })];
      return ways.map((way) =>
        listRow({ title: [badge(line), ` ${t("stop.towards", { stop: name(way.towards) })}`], meta: t("stop.next", { stop: name(way.stop_ids[0] ?? way.towards) }) }),
      );
    });

  // The rides from and to this stop, the newest first, only to read.
  const rides = book.rides.filter((ride) => ride.from_stop_id === stop.id || ride.to_stop_id === stop.id).sort(latestFirst);
  const lead = dayLead(locale, app.today());
  const rideRow = (ride: (typeof rides)[number]) => {
    const line = book.lines.find((known) => known.id === ride.line_id);
    return listRow({
      lead: lead(ride.service_date),
      title: rideTitle(t, { line: line?.public_number ?? t("rides.unknown"), colour: book.colours.get(ride.line_id), from: name(ride.from_stop_id), to: name(ride.to_stop_id) }),
      meta: { inline: factsLine(rideFacts(app, ride)) },
    });
  };

  return columns([
    card({
      title: t("stop.lines"),
      children: [lineRows.length > 0 ? list({ label: t("stop.linesLabel"), items: lineRows }) : text(t("stop.noLines"), { soft: true })],
    }),
    card({
      title: t("stop.rides"),
      count: ridesText(t, rides.length),
      children:
        rides.length > 0
          ? [
              list({ label: t("stop.ridesLabel"), ordered: true, items: rides.slice(0, ridesAtMost).map(rideRow) }),
              rides.length > ridesAtMost ? text(t("stop.lastRides", { shown: ridesAtMost }), { soft: true }) : null,
            ]
          : [text(t("stop.noRides"), { soft: true })],
    }),
  ]);
}

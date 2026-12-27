// The stops at /app/stops: find a stop by part of its name, and see which
// lines stop there by the Turfer's own routes and rides, as "Halte zoeken" in
// the prototype. Only to read: routes and stops are changed and wiped under
// the routes, so this screen never becomes a second place to edit them.
// Only what the Turfer typed counts, no data from elsewhere.
import { type Line, type Stop, findStops, linesAtStops, nameKey } from "@turfer/core";
import { failureOf } from "./api.ts";
import type { App, Still } from "./app.ts";
import { card } from "./components/card.ts";
import { field } from "./components/field.ts";
import { lineBadge } from "./components/line-badge.ts";
import { list, listRow } from "./components/list.ts";
import { loadingState } from "./components/loading-state.ts";
import { renderPage } from "./components/page.ts";
import { hint, region, setHint, text } from "./components/text.ts";
import { ridesAddress } from "./rides.ts";

export { stopsAddress } from "./addresses.ts";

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
      else page([text(t(failureOf(error) === "outdated" ? "app.outdated" : "stops.unreachable"))]);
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
    const row = (stop: Stop) => {
      const here = badges(stop);
      return listRow({ title: stop.name, meta: [...(stop.municipality === null ? [] : [stop.municipality]), ...(here.length > 0 ? here : [t("stops.noLine")])] });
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

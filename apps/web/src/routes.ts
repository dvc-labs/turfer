// The routes at /app/routes: each route of the account with its line, its
// first and last stop, and what it knows and still misses. A route is wiped
// at once, and a message offers for a few seconds to bring it back: the same
// route, not a new one. A ride that took it keeps it, also as a tombstone.
import { type Route, stretchAlong } from "@turfer/core";
import { ridesAddress } from "./rides.ts";
import { failureOf } from "./api.ts";
import type { App, Still } from "./app.ts";
import { button, buttonLink, setBusy } from "./components/button.ts";
import { card } from "./components/card.ts";
import { emptyState } from "./components/empty-state.ts";
import { lineBadge } from "./components/line-badge.ts";
import { keepingFocus, list, listRow } from "./components/list.ts";
import { loadingState } from "./components/loading-state.ts";
import { renderPage } from "./components/page.ts";
import { region, sign, text } from "./components/text.ts";
import { showToast } from "./components/toast.ts";
import { counted, routeFacts } from "./route-text.ts";

export { routesAddress } from "./addresses.ts";
export const newRouteAddress = "/app/routes/new";
export const editRouteAddress = "/app/routes/edit";

export async function showRoutes(app: App, still: Still): Promise<void> {
  const { t, client } = app;
  await app.session.open(still, async (frame) => {
    document.title = t("routes.title");
    const page = (content: Node[], main = true) =>
      renderPage(t, {
        title: { text: t("routes.heading"), label: t("routes.label") },
        back: ridesAddress,
        content,
        ...(main ? { mainAction: { label: t("routes.new"), href: newRouteAddress } } : {}),
        ...frame,
      });
    page([loadingState(t("routes.loading"))], false);
    try {
      await client.load();
    } catch (error) {
      if (!still()) return;
      if (failureOf(error) === "unauthenticated") app.session.expired();
      else page([text(t(failureOf(error) === "outdated" ? "app.outdated" : "routes.unreachable"))], false);
      return;
    }
    if (!still()) return;
    const routes = region([]);
    page([routes.root]);
    draw(app, still, routes.show);
  });
}

function draw(app: App, still: Still, show: (content: Node[]) => void): void {
  const { t, locale, client } = app;
  const failed = (key: "routes.wipeFailed" | "routes.wipeConflict" | "routes.wipeConflictNotLoaded" | "routes.undoConflict" | "routes.undoConflictNotLoaded" | "app.outdated") =>
    showToast({ kind: "error", text: t(key), close: t("message.close") });
  // An undo that failed. No screen shows wiped routes, so the message that
  // says so offers the same undo once more, and stays until it is closed.
  const notBack = (tombstone: Route, key: "routes.undoFailed" | "routes.undoUnknown" | "routes.undoFull") =>
    showToast({ kind: "error", text: t(key), action: { label: t("message.again"), onClick: () => void bringBack(tombstone) }, close: t("message.close") });

  const redraw = () => show([routeList()]);
  // A write of the route maker may end while this list is on show, when the
  // maker was left before its answer came: the list draws again when the
  // book changes, for as long as it is the screen on show.
  // Every control of the list is a new element then, so the keyboard stays
  // on the control it was on, by what that control is for.
  const stopHearing = client.onChange(() => {
    if (still()) keepingFocus(() => controls, redraw);
    else stopHearing();
  });
  // The controls of the list on show, each by the id of its route and what
  // it does.
  const controls = new Map<string, HTMLElement>();

  // What changed elsewhere since the list loaded. It says whether the list
  // on show is the new one; null for someone who went elsewhere meanwhile,
  // or whose session is gone.
  async function reload(): Promise<boolean | null> {
    try {
      await client.load();
    } catch (error) {
      if (!still()) return null;
      if (failureOf(error) !== "unauthenticated") return false;
      app.session.expired();
      return null;
    }
    if (!still()) return null;
    redraw();
    return true;
  }

  async function bringBack(tombstone: Route) {
    // The same route on the version of its tombstone: nothing new is made.
    try {
      await client.putRoute(tombstone.id, { line_id: tombstone.line_id, stop_ids: tombstone.stop_ids, base_version: tombstone.version });
      if (!still()) return;
      redraw();
      showToast({ kind: "success", text: t("routes.restored"), close: t("message.close") });
    } catch (error) {
      if (!still()) return;
      const code = failureOf(error);
      if (code === "unauthenticated") app.session.expired();
      // Another device changed the wiped route, as by bringing it back with
      // other stops: an undo on the version of the tombstone stays refused,
      // however often it is tried, so no other try is offered. The list
      // loads again and shows the route as it is.
      else if (code === "version_conflict" || code === "not_found") {
        const loaded = await reload();
        if (loaded !== null) failed(loaded ? "routes.undoConflict" : "routes.undoConflictNotLoaded");
      }
      // No answer says nothing: the route may be back, and the same undo
      // again gets the same answer from the server.
      // The server runs a newer build and answered: the route is back, and
      // this page cannot read it (build.ts).
      else if (code === "outdated") failed("app.outdated");
      else notBack(tombstone, code === "route_limit_reached" ? "routes.undoFull" : code === "unreachable" || code === "internal_error" ? "routes.undoUnknown" : "routes.undoFailed");
    }
  }

  async function wipe(route: Route, control: HTMLButtonElement) {
    setBusy(control, true);
    try {
      const gone = await client.wipeRoute(route);
      // The answer holds nothing of the route: an undo writes it as this list
      // had it, on the version of its tombstone.
      const tombstone: Route = { ...route, version: gone.version, deleted: true };
      // Its message and its undo belong to this list.
      if (!still()) return;
      redraw();
      showToast({ text: t("routes.wiped"), action: { label: t("routes.undo"), onClick: () => void bringBack(tombstone) }, close: t("message.close") });
    } catch (error) {
      setBusy(control, false);
      if (!still()) return;
      const code = failureOf(error);
      if (code === "unauthenticated") app.session.expired();
      // Another device changed the route, or wiped it, since the list
      // loaded: the list loads again, and says so once it has.
      else if (code === "version_conflict" || code === "not_found") {
        const loaded = await reload();
        if (loaded !== null) failed(loaded ? "routes.wipeConflict" : "routes.wipeConflictNotLoaded");
      }
      // The server runs a newer build and answered: the route is wiped, and
      // this page cannot read it (build.ts). Never "not wiped".
      else if (code === "outdated") failed("app.outdated");
      else failed("routes.wipeFailed");
    }
  }

  function routeRow(route: Route): HTMLLIElement {
    const book = client.book();
    const line = book.lines.find((candidate) => candidate.id === route.line_id);
    const number = line?.public_number ?? "?";
    const stop = (id: string | undefined) => book.stops.find((candidate) => candidate.id === id)?.name ?? "?";
    const [first, last] = [route.stop_ids[0], route.stop_ids.at(-1)];
    const wipeButton = button({ label: t("routes.wipe"), kind: "text", size: "compact", onClick: () => void wipe(route, wipeButton) });
    const edit = buttonLink({ label: t("routes.edit"), href: `${editRouteAddress}?id=${route.id}`, kind: "text", size: "compact" });
    controls.set(`${route.id} edit`, edit).set(`${route.id} wipe`, wipeButton);
    return listRow({
      title: [
        lineBadge({ line: number, name: t("routes.line", { line: number }), colour: book.colours.get(route.line_id) }),
        ` ${stop(first)}`,
        ...(route.stop_ids.length > 1 ? [" ", sign("→", t("routes.to")), ` ${stop(last)}`] : []),
      ],
      meta: routeFacts(t, locale, route.stop_ids.length, stretchAlong(route.stop_ids, book.segments)),
      actions: [edit, wipeButton],
    });
  }

  function routeList(): HTMLElement {
    controls.clear();
    const book = client.book();
    const numberOf = (route: Route) => book.lines.find((line) => line.id === route.line_id)?.public_number ?? "";
    const firstStop = (route: Route) => book.stops.find((stop) => stop.id === route.stop_ids[0])?.name ?? "";
    const shown = [...book.routes].sort(
      (a, b) => numberOf(a).localeCompare(numberOf(b), locale, { numeric: true }) || firstStop(a).localeCompare(firstStop(b), locale) || a.id.localeCompare(b.id),
    );
    return card({
      title: t("routes.all"),
      count: counted(t, "routes.count", shown.length),
      children: [
        shown.length > 0
          ? list({ label: t("routes.heading"), items: shown.map(routeRow) })
          : emptyState({ title: t("routes.empty.title"), text: t("routes.empty.text") }),
      ],
    });
  }

  redraw();
}

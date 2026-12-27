// The routes at /app/routes: each route of the account with its line, its
// first and last stop, and what it knows and still misses. A route is wiped
// at once, and a message offers for a few seconds to bring it back: the same
// route, not a new one. A ride that took it keeps it, also as a tombstone.
// Under the routes, the lines and the stops that no route uses, often made by
// the ride form: they are wiped the same way, once no ride uses them either.
import { type Line, type Route, type Segment, type SegmentTombstone, type Stop, type Tombstone, lineKey, pairKey, stretchAlong } from "@turfer/core";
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
import { subheading } from "./components/section.ts";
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

function draw(app: App, still: Still, show: (content: (Node | null)[]) => void): void {
  const { t, locale, client } = app;
  const failed = (text: string) => showToast({ kind: "error", text, close: t("message.close") });
  // An undo that failed. No screen shows wiped routes, so the message that
  // says so offers the same undo once more, and stays until it is closed.
  const notBack = (tombstone: Route, key: "routes.undoFailed" | "routes.undoUnknown" | "routes.undoFull") =>
    showToast({ kind: "error", text: t(key), action: { label: t("message.again"), onClick: () => void bringBack(tombstone) }, close: t("message.close") });

  const redraw = () => show([routeList(), looseList()]);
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
        if (loaded !== null) failed(t(loaded ? "routes.undoConflict" : "routes.undoConflictNotLoaded"));
      }
      // Its line or a stop is wiped since, as under these routes: a route
      // comes back only on a live line and live stops, so the same undo never
      // succeeds. The list loads again and says so.
      else if (code === "reference_not_found") {
        const loaded = await reload();
        if (loaded !== null) failed(t(loaded ? "routes.undoGone" : "routes.undoGoneNotLoaded"));
      }
      // No answer says nothing: the route may be back, and the same undo
      // again gets the same answer from the server.
      // The server runs a newer build and answered: the route is back, and
      // this page cannot read it (build.ts).
      else if (code === "outdated") failed(t("app.outdated"));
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
        if (loaded !== null) failed(t(loaded ? "routes.wipeConflict" : "routes.wipeConflictNotLoaded"));
      }
      // The server runs a newer build and answered: the route is wiped, and
      // this page cannot read it (build.ts). Never "not wiped".
      else if (code === "outdated") failed(t("app.outdated"));
      else failed(t("routes.wipeFailed"));
    }
  }

  // A line or a stop: how it is wiped, and brought back as the list had it,
  // on the version of its tombstone, so that nothing new is made.
  interface Kind<R extends Line | Stop> {
    kind: "line" | "stop";
    // The answer to the wipe of a stop names the segments it took along.
    wipe: (row: R) => Promise<Tombstone & { segments?: SegmentTombstone[] }>;
    bringBack: (tombstone: R) => Promise<unknown>;
  }
  const lineKind: Kind<Line> = {
    kind: "line",
    wipe: (line) => client.wipeLine(line),
    bringBack: (line) => client.putLine(line.id, { public_number: line.public_number, mode: line.mode, base_version: line.version }),
  };
  const stopKind: Kind<Stop> = {
    kind: "stop",
    wipe: (stop) => client.wipeStop(stop),
    bringBack: (stop) => client.putStop(stop.id, { name: stop.name, municipality: stop.municipality, base_version: stop.version }),
  };

  // What a segment held when its stop was wiped with it: written back once
  // the stop is back. Base is the version of its tombstone, from the answer
  // to the wipe: every try goes on that one, so that a change or a wipe from
  // another device since stays a conflict (Codex on #88).
  type Held = Pick<Segment, "stop_a_id" | "stop_b_id" | "distance_m" | "duration_s"> & { base?: number };
  const segmentsOf = (stopId: string): Held[] =>
    client
      .book()
      .segments.filter((segment) => segment.stop_a_id === stopId || segment.stop_b_id === stopId)
      .map(({ stop_a_id, stop_b_id, distance_m, duration_s }) => ({ stop_a_id, stop_b_id, distance_m, duration_s }));

  // A read, as the list does before it writes what it needs to know first.
  // Null for someone who went elsewhere meanwhile, or whose session is gone.
  async function read(): Promise<boolean | null> {
    try {
      await client.load();
      return still() ? true : null;
    } catch (error) {
      if (!still()) return null;
      if (failureOf(error) !== "unauthenticated") return false;
      app.session.expired();
      return null;
    }
  }

  // The segments a stop took along when it was wiped, written back once the
  // stop is back, each on the version of its tombstone that the answer to
  // the wipe gave (base): only the server knows which segments it took. One
  // that another device wrote since, or whose other stop is gone
  // (version_conflict, not_found), stays as it is: it can never come back as
  // it was. One without an answer, or refused for a reason that may pass, is
  // offered again, on the same version. Lost counts those that could not
  // come back on earlier tries, so that a next try that brings the others
  // back still says so (Codex on #88). The writes go on for someone who went
  // elsewhere meanwhile: an undo that was clicked is done, and only what the
  // screen would say is left out (the caller asks still()). Null once the
  // session is gone.
  async function bringSegmentsBack(held: Held[], lostBefore: number): Promise<{ lost: number; again: Held[] } | null> {
    let lost = lostBefore;
    const again: Held[] = [];
    for (const segment of held) {
      const { stop_a_id, stop_b_id, distance_m, duration_s, base } = segment;
      try {
        await client.putSegment(stop_a_id, stop_b_id, { distance_m, duration_s, base_version: base ?? 0 });
      } catch (error) {
        const code = failureOf(error);
        if (code === "unauthenticated") {
          if (still()) app.session.expired();
          return null;
        }
        if (code === "version_conflict" || code === "not_found") lost += 1;
        else again.push(segment);
      }
    }
    return { lost, again };
  }

  // What the list says once a stop is back, about the segments it took along.
  function sayStopBack(result: { lost: number; again: Held[] }) {
    redraw();
    const { lost, again } = result;
    if (again.length > 0) {
      showToast({
        kind: "error",
        text: counted(t, "routes.loose.stop.segmentsUnsure", again.length),
        action: { label: t("message.again"), onClick: () => void retrySegments(again, lost) },
        close: t("message.close"),
      });
    } else if (lost > 0) failed(counted(t, "routes.loose.stop.segmentsLost", lost));
    else showToast({ kind: "success", text: t("routes.loose.stop.restored"), close: t("message.close") });
  }

  async function retrySegments(held: Held[], lostBefore: number) {
    const result = await bringSegmentsBack(held, lostBefore);
    if (result && still()) sayStopBack(result);
  }

  // Another line of the same number and kind, made since the wipe, as by a
  // ride on another device: the two could not be told apart, so the wiped one
  // does not come back. Only a read tells.
  const twinOf = (line: Line) =>
    client.book().lines.some((other) => other.id !== line.id && lineKey(other.public_number) === lineKey(line.public_number) && other.mode === line.mode);

  // Held are the segments the stop's wipe took along, with their versions;
  // lost, those it took whose values this list never knew.
  async function bringLooseBack<R extends Line | Stop>(how: Kind<R>, tombstone: R, held: Held[], lost: number) {
    const notBackLoose = (key: "undoFailed" | "undoUnknown" | "undoFull") =>
      showToast({
        kind: "error",
        text: t(`routes.loose.${how.kind}.${key}`),
        action: { label: t("message.again"), onClick: () => void bringLooseBack(how, tombstone, held, lost) },
        close: t("message.close"),
      });
    if (how.kind === "line") {
      const loaded = await read();
      if (loaded === null) return;
      // Nothing was written: the same undo may be tried again.
      if (!loaded) {
        notBackLoose("undoFailed");
        return;
      }
      if (twinOf(tombstone as Line)) {
        redraw();
        failed(t("routes.loose.line.undoTwin"));
        return;
      }
    }
    try {
      await how.bringBack(tombstone);
      // The segments of a stop come back also for someone who went elsewhere
      // meanwhile (Codex on #88); only what the list would say is left out.
      if (held.length > 0 || lost > 0) {
        const result = await bringSegmentsBack(held, lost);
        if (result && still()) sayStopBack(result);
        return;
      }
      if (!still()) return;
      redraw();
      showToast({ kind: "success", text: t(`routes.loose.${how.kind}.restored`), close: t("message.close") });
    } catch (error) {
      if (!still()) return;
      const code = failureOf(error);
      if (code === "unauthenticated") app.session.expired();
      // Another device changed it since, or made another stop of its name:
      // the same undo stays refused however often it is tried. The list
      // loads again and says so, without another try.
      else if (code === "version_conflict" || code === "not_found") {
        const loaded = await reload();
        if (loaded !== null) failed(t(`routes.loose.${how.kind}.${loaded ? "undoConflict" : "undoConflictNotLoaded"}`));
      } else if (code === "stop_name_taken") {
        const loaded = await reload();
        if (loaded !== null) failed(t(loaded ? "routes.loose.stop.undoNameTaken" : "routes.loose.stop.undoNameTakenNotLoaded"));
      }
      // The server runs a newer build and answered: it is back, and this page
      // cannot read it (build.ts).
      else if (code === "outdated") failed(t("app.outdated"));
      // No answer says nothing, and room may come back: the same undo is
      // offered again, from a message that stays until it is closed.
      else notBackLoose(code === "line_limit_reached" || code === "stop_limit_reached" ? "undoFull" : code === "unreachable" || code === "internal_error" ? "undoUnknown" : "undoFailed");
    }
  }

  // A wipe that got no answer, by the id of the line or stop: the number of
  // the clock its read was at, and for a stop the segments it read. If that
  // wipe came through, the next try finds the row wiped already, and these
  // tell whether that was this list's wipe (Codex on #88).
  const triedBefore = new Map<string, { held: Held[]; readAt: number }>();

  async function wipeLoose<R extends Line | Stop>(how: Kind<R>, row: R, control: HTMLButtonElement) {
    // A wipe that may have come through is tried again from its message, with
    // the row and the segments of this try: once a read shows the row wiped,
    // the list no longer has it, and only that way leads to its undo (rule 9
    // of the client; Codex on #88).
    const again = (key: "wipeFailed" | "wipeUnknown") =>
      showToast({
        kind: "error",
        text: t(`routes.loose.${how.kind}.${key}`),
        action: { label: t("message.again"), onClick: () => void wipeLoose(how, row, control) },
        close: t("message.close"),
      });
    setBusy(control, true);
    // An undo writes the row as this list had it, so the list reads first:
    // the row must still be as it had it. For a stop, the read also gives the
    // segments the server wipes with it, those that are live when it does
    // (Codex on #88). Without that read nothing is wiped: the same Wis may be
    // tried again.
    const loaded = await read();
    if (loaded === null) return;
    const before = triedBefore.get(row.id);
    if (!loaded) {
      setBusy(control, false);
      // Nothing was written by this try. But a try before it that got no
      // answer may have wiped the row: then it stays not sure (Codex on #88).
      again(before ? "wipeUnknown" : "wipeFailed");
      return;
    }
    const now = how.kind === "line" ? client.line(row.id) : client.stop(row.id);
    let held: Held[];
    let readAt: number;
    if (now && !now.deleted && now.version === row.version) [held, readAt] = [how.kind === "stop" ? segmentsOf(row.id) : [], client.cursor()];
    // Wiped already by a try of this list without an answer.
    else if (now?.deleted && before) ({ held, readAt } = before);
    // Changed or wiped on another device since the list loaded: nothing is
    // wiped here. The list shows it as it is now.
    else {
      redraw();
      failed(t(`routes.loose.${how.kind}.${now?.deleted ? "wipedElsewhere" : "wipeConflict"}`));
      return;
    }
    try {
      const gone = await how.wipe(row);
      triedBefore.delete(row.id);
      // One clock numbers every write of the account, and a wipe takes the
      // numbers right after the read when nothing was written in between,
      // the segments of a stop first and the row last. Only then is the
      // tombstone that of the row as this list read it, and the values of
      // the segments it read those they held: the server gives the tombstone
      // it has of a row wiped already, whatever version is named, so another
      // device may have changed and wiped it meanwhile, or changed a segment.
      // Else no undo is offered: it could write old values over a change
      // from another device (Codex on #88).
      const tookAlong = gone.segments ?? [];
      const mine = gone.version - tookAlong.length === readAt + 1;
      if (!still()) return;
      redraw();
      if (!mine) {
        failed(t(`routes.loose.${how.kind}.wipedUnsure`));
        return;
      }
      // The answer holds nothing of the row: an undo writes it as this list
      // had it, on the version of its tombstone. The segments come back as
      // the answer names them, with what the list read they held, on the
      // versions of the answer (Beslissingen 2026-12-27); one it never read,
      // made on another device, cannot come back as it was.
      const tombstone: R = { ...row, version: gone.version, deleted: true };
      const values = new Map(held.map((segment) => [pairKey(segment.stop_a_id, segment.stop_b_id), segment]));
      const taken = tookAlong.flatMap((segment): Held[] => {
        const known = values.get(pairKey(segment.stop_a_id, segment.stop_b_id));
        return known ? [{ ...known, base: segment.version }] : [];
      });
      showToast({
        text: t(`routes.loose.${how.kind}.wiped`),
        action: { label: t("routes.undo"), onClick: () => void bringLooseBack(how, tombstone, taken, tookAlong.length - taken.length) },
        close: t("message.close"),
      });
    } catch (error) {
      setBusy(control, false);
      if (!still()) return;
      const code = failureOf(error);
      if (code === "unauthenticated") app.session.expired();
      // Another device changed it or wiped it, or a ride or a route took it,
      // since the list loaded (in_use): the list loads again, shows it as it
      // is, and says so once it has.
      else if (code === "version_conflict" || code === "not_found" || code === "in_use") {
        const reloaded = await reload();
        const key = code === "in_use" ? (reloaded ? "wipeInUse" : "wipeInUseNotLoaded") : reloaded ? "wipeConflict" : "wipeConflictNotLoaded";
        if (reloaded !== null) failed(t(`routes.loose.${how.kind}.${key}`));
      } else if (code === "outdated") failed(t("app.outdated"));
      // No answer says nothing: the server may have wiped it, and the
      // segments of a stop with it. The same wipe again gets the same
      // tombstone, and its undo brings back what this one held.
      else if (code === "unreachable" || code === "internal_error") {
        triedBefore.set(row.id, { held, readAt });
        again("wipeUnknown");
      } else failed(t(`routes.loose.${how.kind}.wipeFailed`));
    }
  }

  // A line or a stop that no route uses. One that a live ride uses has no
  // Wis, which the server would refuse (in_use), but says what to do first.
  function looseRow<R extends Line | Stop>(how: Kind<R>, row: R, title: (Node | string)[], about: string | null, rides: number): HTMLLIElement {
    const wipeButton = button({ label: t("routes.wipe"), kind: "text", size: "compact", onClick: () => void wipeLoose(how, row, wipeButton) });
    if (rides === 0) controls.set(`${how.kind} ${row.id} wipe`, wipeButton);
    const meta = [about, rides > 0 ? counted(t, "routes.loose.inRides", rides) : null].filter((part): part is string => part !== null && part !== "");
    return listRow({ title, ...(meta.length > 0 ? { meta: meta.join(" · ") } : {}), actions: rides === 0 ? [wipeButton] : [] });
  }

  function looseList(): HTMLElement | null {
    const book = client.book();
    const routeLines = new Set(book.routes.map((route) => route.line_id));
    const routeStops = new Set(book.routes.flatMap((route) => route.stop_ids));
    const lines = book.lines
      .filter((line) => !routeLines.has(line.id))
      .sort((a, b) => a.public_number.localeCompare(b.public_number, locale, { numeric: true }) || a.mode.localeCompare(b.mode) || a.id.localeCompare(b.id));
    const stops = book.stops
      .filter((stop) => !routeStops.has(stop.id))
      .sort((a, b) => a.name.localeCompare(b.name, locale) || (a.municipality ?? "").localeCompare(b.municipality ?? "", locale) || a.id.localeCompare(b.id));
    if (lines.length === 0 && stops.length === 0) return null;
    const lineRow = (line: Line) =>
      looseRow(
        lineKind,
        line,
        [lineBadge({ line: line.public_number, name: t("routes.line", { line: line.public_number }), colour: book.colours.get(line.id) }), ` ${t(`rideForm.modes.${line.mode}`)}`],
        null,
        book.rides.filter((ride) => ride.line_id === line.id).length,
      );
    const stopRow = (stop: Stop) =>
      looseRow(stopKind, stop, [stop.name], stop.municipality, book.rides.filter((ride) => ride.from_stop_id === stop.id || ride.to_stop_id === stop.id).length);
    return card({
      title: t("routes.loose.title"),
      children: [
        ...(lines.length > 0 ? [subheading(t("routes.loose.lines")), list({ label: t("routes.loose.linesLabel"), items: lines.map(lineRow) })] : []),
        ...(stops.length > 0 ? [subheading(t("routes.loose.stops")), list({ label: t("routes.loose.stopsLabel"), items: stops.map(stopRow) })] : []),
      ],
    });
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

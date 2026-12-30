// The routes at /app/routes: each route of the account with its line, its
// first and last stop, and what it knows and still misses. A route is wiped
// at once, and a message offers for a few seconds to bring it back: the same
// route, not a new one. A ride that took it keeps it, also as a tombstone.
// Under the routes, the lines and the stops that no route uses, often made by
// the ride form: they are wiped the same way, once no ride uses them either.
import { type Line, type Route, type Segment, type SegmentTombstone, type Stop, type Tombstone, lineKey, pairKey, stretchAlong } from "@turfer/core";
import { ridesAddress } from "./rides.ts";
import { ApiFailure, failureOf } from "./api.ts";
import type { App, Still } from "./app.ts";
import { button, buttonLink } from "./components/button.ts";
import { card } from "./components/card.ts";
import { emptyState } from "./components/empty-state.ts";
import { lineBadge } from "./components/line-badge.ts";
import { keepingFocus, list, listRow } from "./components/list.ts";
import { loadingState } from "./components/loading-state.ts";
import { renderPage } from "./components/page.ts";
import { region, sign, text } from "./components/text.ts";
import { subheading } from "./components/section.ts";
import { mayGoThrough, outcomeOf } from "./outcome.ts";
import { counted, routeFacts, routeOrder } from "./route-text.ts";
import { type Counts, NotBrought, type Remark, type Tell, type Wiped, wipeUndo } from "./wipe-undo.ts";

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
      else page([text(t(outcomeOf(failureOf(error)) === "updated" ? "app.outdated" : "routes.unreachable"))], false);
      return;
    }
    if (!still()) return;
    const routes = region([]);
    page([routes.root]);
    draw(app, still, routes.show, routes.root);
  });
}

function draw(app: App, still: Still, show: (content: (Node | null)[]) => void, within: HTMLElement): void {
  const { t, locale, client } = app;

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

  // Wiping a route, a line or a stop and bringing them back, as every list
  // does (wipe-undo.ts): a wipe while the message of the last one stands
  // counts along, also of another kind ("1 route en 2 haltes gewist"). No
  // screen shows wiped rows: an undo that failed and may still go through is
  // offered again from its message (part 2).
  type Row = "route" | "line" | "stop";
  const listed = new Intl.ListFormat(locale, { type: "conjunction" });
  const many = (counts: Counts<Row>) =>
    listed.format(
      (["route", "line", "stop"] as const).flatMap((kind) => {
        const count = counts.get(kind) ?? 0;
        return count === 0 ? [] : [t(`routes.many.${kind}.${count === 1 ? "one" : "other"}`, { count })];
      }),
    );
  const total = (counts: Counts<Row>) => [...counts.values()].reduce((sum, count) => sum + count, 0);
  const only = (counts: Counts<Row>): Row | undefined => (total(counts) === 1 ? [...counts.keys()][0] : undefined);
  const wipes = wipeUndo<Row>({
    app,
    still,
    redraw,
    reload,
    controls: () => controls,
    within: () => within,
    words: {
      undo: t("routes.undo"),
      wiped: (counts) => {
        const kind = only(counts);
        if (kind === "route") return t("routes.wiped");
        if (kind) return t(`routes.loose.${kind}.wiped`);
        return t("routes.wipedMany", { what: many(counts) });
      },
      restored: (counts) => {
        const kind = only(counts);
        if (kind === "route") return t("routes.restored");
        if (kind) return t(`routes.loose.${kind}.restored`);
        return t("routes.restoredMany", { what: many(counts) });
      },
      wipeUnsure: (kind) => (kind === "route" ? t("routes.wipeUnknown") : t(`routes.loose.${kind}.wipeUnknown`)),
      wipeConflict: (kind, loaded, code) => {
        if (kind === "route") return t(loaded ? "routes.wipeConflict" : "routes.wipeConflictNotLoaded");
        // A ride or a route took it since the list loaded.
        if (code === "in_use") return t(`routes.loose.${kind}.${loaded ? "wipeInUse" : "wipeInUseNotLoaded"}`);
        return t(`routes.loose.${kind}.${loaded ? "wipeConflict" : "wipeConflictNotLoaded"}`);
      },
      wipeFailed: (kind) => (kind === "route" ? t("routes.wipeFailed") : t(`routes.loose.${kind}.wipeFailed`)),
      notBack: (kind, why, loaded, code) => {
        if (kind === "route") {
          switch (why) {
            case "unsure":
              return t("routes.undoUnknown");
            case "notNow":
              return t("routes.undoFull");
            case "conflict":
              return t(loaded ? "routes.undoConflict" : "routes.undoConflictNotLoaded");
            // Its line or a stop is wiped since, as under these routes: a
            // route comes back only on a live line and live stops.
            case "gone":
            case "waits":
              return t(loaded ? "routes.undoGone" : "routes.undoGoneNotLoaded");
            case "refused":
              return t("routes.undoRefused");
          }
        }
        switch (why) {
          case "unsure":
            return t(`routes.loose.${kind}.undoUnknown`);
          case "notNow":
            return t(`routes.loose.${kind}.undoFull`);
          // Another stop has its name since.
          case "conflict":
            if (kind === "stop" && code === "stop_name_taken") return t(loaded ? "routes.loose.stop.undoNameTaken" : "routes.loose.stop.undoNameTakenNotLoaded");
            return t(`routes.loose.${kind}.${loaded ? "undoConflict" : "undoConflictNotLoaded"}`);
          case "gone":
          case "waits":
          case "refused":
            return t(`routes.loose.${kind}.undoRefused`);
        }
      },
      // As the list of rides: without an answer a row may be back, and is
      // never counted as not back (rule 7).
      notAllBack: (back, notBack, again, loaded) => {
        const sure = (["notNow", "waits", "conflict", "gone", "refused"] as const).flatMap((reason) => {
          const counts = notBack.get(reason);
          return counts ? [t(`routes.notBackAs.${reason}`, { what: many(counts) })] : [];
        });
        const unsure = notBack.get("unsure");
        return [
          total(back) > 0 ? t("routes.undoBack", { back: many(back) }) : null,
          sure.length > 0 ? t("routes.undoNotBack", { which: listed.format(sure) }) : null,
          unsure ? t("routes.undoUnsureOf", { what: many(unsure) }) : null,
          again ? t("routes.undoTail.again") : null,
          loaded === true ? t("routes.undoTail.loaded") : loaded === false ? t("routes.undoTail.notLoaded") : null,
        ]
          .filter((part) => part !== null)
          .join(" ");
      },
    },
  });

  // The answer holds nothing of the route: an undo writes it as this list had
  // it, on the version of its own wipe.
  async function wipeRoute(route: Route): Promise<Wiped<Row>> {
    const gone = await client.wipeRoute(route);
    const tombstone: Route = { ...route, version: gone.version, deleted: true };
    return {
      kind: "route",
      // It comes back only on a live line and live stops: those of this undo
      // that did not come back yet, it waits for.
      needs: [tombstone.line_id, ...tombstone.stop_ids],
      bringBack: async () => {
        await client.putRoute(tombstone.id, { line_id: tombstone.line_id, stop_ids: tombstone.stop_ids, base_version: tombstone.version });
      },
    };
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
  // screen would say is left out (wipe-undo.ts asks still()). A session that
  // is gone stops it, as sign-in.
  async function bringSegmentsBack(held: Held[], lostBefore: number): Promise<Remark | void> {
    let lost = lostBefore;
    const again: Held[] = [];
    for (const segment of held) {
      const { stop_a_id, stop_b_id, distance_m, duration_s, base } = segment;
      try {
        await client.putSegment(stop_a_id, stop_b_id, { distance_m, duration_s, base_version: base ?? 0 });
      } catch (error) {
        const code = failureOf(error);
        if (code === "unauthenticated") throw new ApiFailure(code);
        // Its other stop is one this list wiped and that did not come back
        // yet, but may: the segment waits for it, and is offered again with
        // it, never counted as lost (Codex on #97).
        const waits = code === "not_found" && (stopsWaiting.has(stop_a_id) || stopsWaiting.has(stop_b_id));
        if (!waits && (code === "version_conflict" || code === "not_found")) lost += 1;
        else again.push(segment);
      }
    }
    // What the list says once a stop is back, about the segments it took
    // along.
    if (again.length > 0) return { outcome: "unsure", text: counted(t, "routes.loose.stop.segmentsUnsure", again.length), again: () => bringSegmentsBack(again, lost) };
    if (lost > 0) return { outcome: "conflict", text: counted(t, "routes.loose.stop.segmentsLost", lost) };
  }

  // Another line of the same number and kind, made since the wipe, as by a
  // ride on another device: the two could not be told apart, so the wiped one
  // does not come back. Only a read tells.
  const twinOf = (line: Line) =>
    client.book().lines.some((other) => other.id !== line.id && lineKey(other.public_number) === lineKey(line.public_number) && other.mode === line.mode);

  // The stops this list wiped whose undo failed, and may still go through:
  // a segment that needs one of them waits for it.
  const stopsWaiting = new Set<string>();

  // Held are the segments the stop's wipe took along, with their versions;
  // lost, those it took whose values this list never knew.
  async function bringLooseBack<R extends Line | Stop>(how: Kind<R>, tombstone: R, held: Held[], lost: number): Promise<Remark | void> {
    if (how.kind === "line") {
      try {
        await client.load();
      } catch (error) {
        if (outcomeOf(failureOf(error)) === "signedOut") throw error;
        // Nothing was written: the same undo may be tried again.
        throw new NotBrought(t("routes.loose.line.undoFailed"), true);
      }
      if (twinOf(tombstone as Line)) throw new NotBrought(t("routes.loose.line.undoTwin"), false);
    }
    try {
      await how.bringBack(tombstone);
      stopsWaiting.delete(tombstone.id);
    } catch (error) {
      if (how.kind === "stop" && mayGoThrough(outcomeOf(failureOf(error)))) stopsWaiting.add(tombstone.id);
      else stopsWaiting.delete(tombstone.id);
      throw error;
    }
    // The segments of a stop come back also for someone who went elsewhere
    // meanwhile (Codex on #88); only what the list would say is left out.
    if (held.length > 0 || lost > 0) return bringSegmentsBack(held, lost);
  }

  // A wipe that got no answer, by the id of the line or stop: the number of
  // the clock its read was at, and for a stop the segments it read. If that
  // wipe came through, the next try finds the row wiped already, and these
  // tell whether that was this list's wipe (Codex on #88).
  const triedBefore = new Map<string, { held: Held[]; readAt: number }>();

  async function wipeLoose<R extends Line | Stop>(how: Kind<R>, row: R, tell: Tell): Promise<Wiped<Row> | null> {
    // An undo writes the row as this list had it, so the list reads first:
    // the row must still be as it had it. For a stop, the read also gives the
    // segments the server wipes with it, those that are live when it does
    // (Codex on #88). Without that read nothing is wiped: the same Wis may be
    // tried again, also from the message once a read shows the row wiped and
    // the list no longer has it (rule 9 of the client; Codex on #88).
    const loaded = await read();
    if (loaded === null) return null;
    const before = triedBefore.get(row.id);
    if (!loaded) {
      // Nothing was written by this try. But a try before it that got no
      // answer may have wiped the row: then it stays not sure (Codex on #88).
      tell(before ? "unsure" : "refusedForNow", t(`routes.loose.${how.kind}.${before ? "wipeUnknown" : "wipeFailed"}`), true);
      return null;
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
      tell("conflict", t(`routes.loose.${how.kind}.${now?.deleted ? "wipedElsewhere" : "wipeConflict"}`));
      return null;
    }
    let gone: Tombstone & { segments?: SegmentTombstone[] };
    try {
      gone = await how.wipe(row);
    } catch (error) {
      // No answer says nothing: the server may have wiped it, and the
      // segments of a stop with it. The same wipe again gets the same
      // tombstone, and its undo brings back what this one held.
      if (outcomeOf(failureOf(error)) === "unsure") triedBefore.set(row.id, { held, readAt });
      throw error;
    }
    triedBefore.delete(row.id);
    // One clock numbers every write of the account, and a wipe takes the
    // numbers right after the read when nothing was written in between, the
    // segments of a stop first and the row last. Only then is the tombstone
    // that of the row as this list read it, and the values of the segments it
    // read those they held: the server gives the tombstone it has of a row
    // wiped already, whatever version is named, so another device may have
    // changed and wiped it meanwhile, or changed a segment. Else no undo is
    // offered: it could write old values over a change from another device
    // (Codex on #88).
    const tookAlong = gone.segments ?? [];
    if (gone.version - tookAlong.length !== readAt + 1) {
      if (still()) {
        redraw();
        tell("conflict", t(`routes.loose.${how.kind}.wipedUnsure`));
      }
      return null;
    }
    // The answer holds nothing of the row: an undo writes it as this list had
    // it, on the version of its tombstone. The segments come back as the
    // answer names them, with what the list read they held, on the versions
    // of the answer (Beslissingen 2026-12-27); one it never read, made on
    // another device, cannot come back as it was.
    const tombstone: R = { ...row, version: gone.version, deleted: true };
    const values = new Map(held.map((segment) => [pairKey(segment.stop_a_id, segment.stop_b_id), segment]));
    const taken = tookAlong.flatMap((segment): Held[] => {
      const known = values.get(pairKey(segment.stop_a_id, segment.stop_b_id));
      return known ? [{ ...known, base: segment.version }] : [];
    });
    return { kind: how.kind, id: tombstone.id, bringBack: () => bringLooseBack(how, tombstone, taken, tookAlong.length - taken.length) };
  }

  // A line or a stop that no route uses. One that a live ride uses has no
  // Wis, which the server would refuse (in_use), but says what to do first.
  function looseRow<R extends Line | Stop>(how: Kind<R>, row: R, title: (Node | string)[], about: string | null, rides: number, name: string): HTMLLIElement {
    const wipeButton = button({
      label: t("routes.wipe"),
      name,
      kind: "text",
      size: "compact",
      onClick: (event) => void wipes.wipe(how.kind, `${how.kind} ${row.id}`, (tell) => wipeLoose(how, row, tell), wipeButton, event),
    });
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
        t("routes.named.line", { line: line.public_number, mode: t(`rideForm.modes.${line.mode}`).toLowerCase() }),
      );
    const stopRow = (stop: Stop) =>
      looseRow(
        stopKind,
        stop,
        [stop.name],
        stop.municipality,
        book.rides.filter((ride) => ride.from_stop_id === stop.id || ride.to_stop_id === stop.id).length,
        stop.municipality === null ? t("routes.named.stop", { stop: stop.name }) : t("routes.named.stopIn", { stop: stop.name, municipality: stop.municipality }),
      );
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
    // Which route each action is for, for a screen reader: its line and its
    // first and last stop (L7 of the UI review of 3.9a).
    const which =
      route.stop_ids.length > 1 ? t("routes.named.route", { line: number, from: stop(first), to: stop(last) }) : t("routes.named.single", { line: number, from: stop(first) });
    const wipeButton = button({
      label: t("routes.wipe"),
      name: t("routes.named.wipe", { route: which }),
      kind: "text",
      size: "compact",
      onClick: (event) => void wipes.wipe("route", `route ${route.id}`, () => wipeRoute(route), wipeButton, event),
    });
    const edit = buttonLink({ label: t("routes.edit"), name: t("routes.named.edit", { route: which }), href: `${editRouteAddress}?id=${route.id}`, kind: "text", size: "compact" });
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
    const shown = [...book.routes].sort(routeOrder(book, locale));
    return card({
      title: t("routes.all"),
      count: counted(t, "routes.count", shown.length),
      children: [
        shown.length > 0
          ? list({ label: t("routes.heading"), items: shown.map(routeRow) })
          : emptyState({ title: t("routes.empty.title"), text: t("routes.empty.text"), level: 3 }),
      ],
    });
  }

  redraw();
}

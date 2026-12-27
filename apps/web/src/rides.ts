// The rides at /app/rides: the list, the latest first, and the calendar with
// how many rides each day has. A ride is wiped at once, and a message offers
// for a few seconds to bring it back: the same ride, not a new one.
import { type Ride, firstRideDay } from "@turfer/core";
import { formatDay } from "@turfer/i18n";
import { exportAddress, paybackAddress, routesAddress, statsAddress, stopsAddress } from "./addresses.ts";
import { failureOf, passName } from "./api.ts";
import type { App, Still } from "./app.ts";
import { button, buttonLink, setBusy } from "./components/button.ts";
import { card } from "./components/card.ts";
import { emptyState } from "./components/empty-state.ts";
import { type Pager, keepingFocus, list, listRow, pager } from "./components/list.ts";
import { loadingState } from "./components/loading-state.ts";
import { monthGrid } from "./components/month-grid.ts";
import { renderPage } from "./components/page.ts";
import { columns, link, region, row, text } from "./components/text.ts";
import { showToast } from "./components/toast.ts";
import { explainRule, rideFacts, rideRuleOf, rideTitle, rideValues, ridesText } from "./ride-text.ts";
import type { Frame } from "./sign-in.ts";

export const ridesAddress = "/app/rides";
export const newRideAddress = "/app/rides/new";
export const editRideAddress = "/app/rides/edit";

// A long list shows a part at a time: five rides on a phone, where the
// calendar stands under the list, and eight where they stand side by side.
const perPageOnPhone = 5;
const perPageSideBySide = 8;

// The latest first: by day, then by departure.
const latestFirst = (a: Ride, b: Ride) =>
  b.service_date.localeCompare(a.service_date) || (b.planned_departure ?? "").localeCompare(a.planned_departure ?? "") || b.version - a.version;

export async function showRides(app: App, still: Still): Promise<void> {
  const { t, client } = app;
  await app.session.open(still, async (frame) => {
    document.title = t("rides.title");
    const page = (content: Node[], main = true) =>
      renderPage(t, {
        title: { text: t("rides.heading") },
        content,
        ...(main ? { mainAction: { label: t("rides.new"), href: newRideAddress } } : {}),
        ...frame,
      });
    page([loadingState(t("rides.loading"))], false);
    try {
      await client.load();
    } catch (error) {
      if (!still()) return;
      // Nobody is signed in any more: sign-in, not a screen that cannot load.
      if (failureOf(error) === "unauthenticated") app.session.expired();
      // Not something that just happened but what this screen is.
      else page([text(t(failureOf(error) === "outdated" ? "app.outdated" : "rides.unreachable"))], false);
      return;
    }
    if (still()) draw(app, frame, still);
  });
}

function draw(app: App, frame: Frame, still: Still): void {
  const { t, locale, client } = app;
  const today = app.today();
  // The day picked in the calendar, if any: the list then shows that day.
  let picked: string | null = null;
  // The part of the list on show, and how many rides a part holds.
  let page = 0;
  let perPage = perPageOnPhone;
  let book = client.book();

  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(`${locale}-BE`, { ...options, timeZone: "UTC" });
  const [weekday, date, dated] = [format({ weekday: "short" }), format({ day: "2-digit", month: "2-digit" }), format({ day: "2-digit", month: "2-digit", year: "2-digit" })];
  const atNoon = (day: string) => new Date(`${day}T12:00:00Z`);
  // The day of the week above the date, as in the prototype. In another year
  // than this one, the year belongs with the day.
  const lead = (day: string) =>
    [weekday.format(atNoon(day)).replace(".", ""), (day.slice(0, 4) === today.slice(0, 4) ? date : dated).format(atNoon(day))] as const;

  const failed = (
    key:
      | "rides.wipeFailed"
      | "rides.wipeConflict"
      | "rides.wipeConflictNotLoaded"
      | "rides.undoConflict"
      | "rides.undoConflictNotLoaded"
      | "rides.undoGone"
      | "rides.undoGoneNotLoaded"
      | "app.outdated",
  ) =>
    showToast({ kind: "error", text: t(key), close: t("message.close") });
  // An undo that failed. No screen shows wiped rides, so the message that
  // says so offers the same undo once more, and stays until it is closed.
  const notBack = (tombstone: Ride, key: "rides.undoFailed" | "rides.undoUnknown") =>
    showToast({ kind: "error", text: t(key), action: { label: t("message.again"), onClick: () => void bringBack(tombstone) }, close: t("message.close") });

  // After a ride went or came back: the list and the days of the calendar.
  // The list may follow a ride, to the part that holds it.
  const redraw = (follow: string | null = null) => {
    book = client.book();
    counts = perDay();
    rides.show([rideList(follow)]);
    grid.refresh();
  };

  // A write of another screen may end while this list is on show: a ride
  // kept in a form that was left before its answer came. The list read the
  // account before that, so it draws again when the book changes, for as
  // long as it is the screen on show.
  // Every control of the list is a new element then, so the keyboard stays
  // on the control it was on, by what that control is for (controls below),
  // and the list leafs to the part that holds its ride.
  const stopHearing = client.onChange(() => {
    if (still()) keepingFocus(() => controls, (held) => redraw(held?.split(" ")[0]));
    else stopHearing();
  });
  // The controls of the list on show, each by the id of its ride and what it
  // does; those that are of no ride by their own name.
  const controls = new Map<string, HTMLElement>();

  // What changed elsewhere since the list loaded, as after a wipe that was
  // refused because another device changed the ride. It says whether the
  // list on show is the new one; null for someone who went elsewhere
  // meanwhile, or whose session is gone.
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

  async function bringBack(tombstone: Ride) {
    // The same ride on the version of its tombstone: nothing new is made.
    try {
      await client.putRide(tombstone.id, { ...rideValues(tombstone), base_version: tombstone.version });
      // Someone who went to another screen meanwhile sees nothing of it.
      if (!still()) return;
      redraw();
      showToast({ kind: "success", text: t("rides.restored"), close: t("message.close") });
    } catch (error) {
      if (!still()) return;
      const code = failureOf(error);
      const rule = rideRuleOf(code);
      if (rule) await explainRule(app, rule);
      else if (code === "unauthenticated") app.session.expired();
      // Another device changed the wiped ride, as by bringing it back in
      // another form: an undo on the version of the tombstone stays refused.
      // The list loads again and shows the ride as it is.
      else if (code === "version_conflict" || code === "not_found") {
        const loaded = await reload();
        if (loaded !== null) failed(loaded ? "rides.undoConflict" : "rides.undoConflictNotLoaded");
      }
      // Its line or a stop is wiped since, on another device or in the list
      // of routes: a ride comes back only on a live line and live stops, so
      // the same undo never succeeds. The list loads again and says so.
      else if (code === "reference_not_found") {
        const loaded = await reload();
        if (loaded !== null) failed(loaded ? "rides.undoGone" : "rides.undoGoneNotLoaded");
      }
      // No answer says nothing: the ride may be back. The same undo again
      // gets the same answer from the server, and never a second ride.
      // The server runs a newer build and answered: the ride is back, and
      // this page cannot read it (build.ts).
      else if (code === "outdated") failed("app.outdated");
      else notBack(tombstone, code === "unreachable" || code === "internal_error" ? "rides.undoUnknown" : "rides.undoFailed");
    }
  }

  async function wipe(ride: Ride, control: HTMLButtonElement) {
    setBusy(control, true);
    try {
      const gone = await client.wipeRide(ride);
      // The answer holds nothing of the ride, not even its note: an undo
      // writes it as this list had it, on the version of its tombstone.
      const tombstone: Ride = { ...ride, version: gone.version, deleted: true };
      // The ride is wiped. Its message and its undo belong to this list:
      // someone who went to another screen meanwhile sees nothing of it.
      if (!still()) return;
      redraw();
      showToast({
        text: t("rides.wiped"),
        action: { label: t("rides.undo"), onClick: () => void bringBack(tombstone) },
        close: t("message.close"),
      });
    } catch (error) {
      setBusy(control, false);
      if (!still()) return;
      const code = failureOf(error);
      // Nobody is signed in any more: sign-in takes the place of the list.
      if (code === "unauthenticated") app.session.expired();
      // Another device changed the ride, or wiped it, since the list loaded.
      // A wipe on the version this list saw stays refused: the list loads
      // again, and the next wipe goes on the version it then shows. The
      // message comes once that is done, and says the list was loaded again
      // only when it was.
      else if (code === "version_conflict" || code === "not_found") {
        const loaded = await reload();
        if (loaded !== null) failed(loaded ? "rides.wipeConflict" : "rides.wipeConflictNotLoaded");
      }
      // The server runs a newer build and answered: the ride is wiped, and
      // this page cannot read it (build.ts). Never "not wiped".
      else if (code === "outdated") failed("app.outdated");
      else failed("rides.wipeFailed");
    }
  }

  function rideRow(ride: Ride): HTMLLIElement {
    const line = book.lines.find((candidate) => candidate.id === ride.line_id);
    const stop = (id: string) => book.stops.find((candidate) => candidate.id === id)?.name ?? t("rides.unknown");
    const number = line?.public_number ?? t("rides.unknown");
    // A ride keeps the product it was logged with, also once that is wiped.
    const product = ride.wallet_item_id === null ? undefined : passName(client.product(ride.wallet_item_id));
    const meta = rideFacts(app, ride, product);
    const wipeButton = button({ label: t("rides.wipe"), kind: "text", size: "compact", onClick: () => void wipe(ride, wipeButton) });
    const [back, edit] = [
      buttonLink({ label: t("rides.return"), href: `${newRideAddress}?return=${ride.id}`, kind: "text", size: "compact" }),
      buttonLink({ label: t("rides.edit"), href: `${editRideAddress}?id=${ride.id}`, kind: "text", size: "compact" }),
    ];
    controls.set(`${ride.id} return`, back).set(`${ride.id} edit`, edit).set(`${ride.id} wipe`, wipeButton);
    return listRow({
      lead: lead(ride.service_date),
      // An arrow between the stops, as in the prototype, said as a word.
      title: rideTitle(t, { line: number, colour: book.colours.get(ride.line_id), from: stop(ride.from_stop_id), to: stop(ride.to_stop_id) }),
      meta: meta.join(" · "),
      actions: [back, edit, wipeButton],
    });
  }

  function rideList(follow: string | null = null): HTMLElement {
    controls.clear();
    const shown = book.rides.filter((ride) => picked === null || ride.service_date === picked).sort(latestFirst);
    const all =
      picked === null
        ? null
        : button({
            label: t("rides.showAll"),
            kind: "secondary",
            size: "compact",
            onClick: () => {
              // The calendar stays on the month it shows.
              grid.show((picked ?? today).slice(0, 7));
              picked = null;
              page = 0;
              redraw();
            },
          });
    if (all) controls.set("all", all);
    const filter = all ? row([all]) : null;
    const empty =
      picked === null
        ? emptyState({ title: t("rides.empty.title"), text: t("rides.empty.text") })
        : emptyState({ title: t("rides.emptyDay.title"), text: t("rides.emptyDay.text") });
    // The part that holds the ride the keyboard is on, where the list is
    // drawn anew for a change the visitor did not make.
    const followed = shown.findIndex((ride) => ride.id === follow);
    if (followed !== -1) page = Math.floor(followed / perPage);
    // A part at a time. The last part may have emptied, as after a wipe.
    page = Math.max(0, Math.min(page, Math.ceil(shown.length / perPage) - 1));
    const first = page * perPage;
    const part = shown.slice(first, first + perPage);
    const turn = (by: number) => () => {
      page += by;
      rides.show([rideList()]);
      // The keyboard stays on the button that was used, or on the other one
      // where there is nothing further that way.
      const used = by < 0 ? pages?.previous : pages?.next;
      (used?.disabled ? (by < 0 ? pages?.next : pages?.previous) : used)?.focus();
    };
    pages =
      shown.length > perPage
        ? pager({
            label: t("rides.pages"),
            position: t("rides.position", { from: first + 1, to: first + part.length, total: shown.length }),
            previous: { label: t("rides.previous"), onClick: page > 0 ? turn(-1) : undefined },
            next: { label: t("rides.next"), onClick: first + perPage < shown.length ? turn(1) : undefined },
          })
        : null;
    if (pages) controls.set("previous", pages.previous).set("next", pages.next);
    return card({
      // All rides, or the day that was picked in the calendar.
      title: picked === null ? t("rides.all") : formatDay(picked, locale),
      count: ridesText(t, shown.length),
      children: [filter, part.length > 0 ? list({ label: t("rides.heading"), ordered: true, items: part.map(rideRow) }) : empty, pages?.root ?? null],
    });
  }
  // The pager of the list on show, if the list needs one.
  let pages: Pager | null = null;

  const perDay = () => {
    const days = new Map<string, number>();
    for (const ride of book.rides) days.set(ride.service_date, (days.get(ride.service_date) ?? 0) + 1);
    return days;
  };
  let counts = perDay();
  const grid = monthGrid({
    month: today.slice(0, 7),
    today,
    min: firstRideDay,
    max: today,
    locale,
    labels: { previousMonth: t("date.previousMonth"), nextMonth: t("date.nextMonth") },
    onPick: (day) => {
      picked = day;
      page = 0;
      grid.show(day.slice(0, 7), day);
      rides.show([rideList()]);
      grid.focus();
    },
    cell: (day) => {
      const count = counts.get(day) ?? 0;
      return count > 0 ? { detail: String(count), name: ridesText(t, count), marked: true } : undefined;
    },
  });
  const rides = region([rideList()]);

  renderPage(t, {
    title: { text: t("rides.heading") },
    content: [
      // The other screens about the rides: real links, each at its address.
      row([
        link({ label: t("rides.stats"), href: statsAddress }),
        link({ label: t("rides.payback"), href: paybackAddress }),
        link({ label: t("rides.routes"), href: routesAddress }),
        link({ label: t("rides.stops"), href: stopsAddress }),
        link({ label: t("rides.export"), href: exportAddress }),
      ]),
      columns([rides.root, card({ title: t("rides.calendar"), children: [grid.root] })], {
        // Side by side there is room: eight rides at a time, and the month
        // before in the calendar. On a phone neither, to keep the page short.
        onColumns: (count) => {
          const sideBySide = count > 1;
          perPage = sideBySide ? perPageSideBySide : perPageOnPhone;
          page = 0;
          rides.show([rideList()]);
          grid.setPrevious(sideBySide);
        },
      }),
    ],
    mainAction: { label: t("rides.new"), href: newRideAddress },
    ...frame,
  });
}

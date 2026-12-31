// The rides at /app/rides: the list, the latest first, and the calendar with
// how many rides each day has. A ride is wiped at once, and a message offers
// for a few seconds to bring it back: the same ride, not a new one.
import { type Ride, firstRideDay } from "@turfer/core";
import { counted, formatDay } from "@turfer/i18n";
import { exportAddress, paybackAddress, routesAddress, statsAddress, stopsAddress } from "./addresses.ts";
import type { App, Still } from "./app.ts";
import { stopNameOf } from "./book-text.ts";
import { button } from "./components/button.ts";
import { card } from "./components/card.ts";
import { emptyState } from "./components/empty-state.ts";
import { type Pager, focusStays, keepingFocus, list, listRow, pager, rowButton, rowLink } from "./components/list.ts";
import { monthGrid } from "./components/month-grid.ts";
import { renderPage } from "./components/page.ts";
import { columns, link, region, row, text } from "./components/text.ts";
import { tile, tileGrid } from "./components/tile.ts";
import { followBook, loadScreen, readBook } from "./load-screen.ts";
import { dayLead, explainRule, factsLine, latestFirst, rideRuleOf, rideSummary, rideValues, ridesText } from "./ride-text.ts";
import type { Frame } from "./sign-in.ts";
import { statTile, statTiles, tileFacts } from "./stat-tiles.ts";
import { type Counts, type Wiped, wipeUndo } from "./wipe-undo.ts";

// One address for the rides, also for the way into the app in the header.
export { ridesAddress } from "./addresses.ts";
export const newRideAddress = "/app/rides/new";
export const editRideAddress = "/app/rides/edit";

// A long list shows a part at a time: five rides on a phone, where the
// calendar stands under the list, and eight where they stand side by side.
const perPageOnPhone = 5;
const perPageSideBySide = 8;

// The latest first: by day, then by departure.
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
    const waiting = (content: Node[]) => page(content, false);
    if (await loadScreen(app, still, { read: () => client.load(), page: waiting, waiting: "rides.loading", unreachable: "rides.unreachable" })) draw(app, frame, still);
  });
}

function draw(app: App, frame: Frame, still: Still): void {
  const { t, locale, client } = app;
  // Today, as the list was last drawn. A list may stay open past midnight:
  // yesterday stayed today then, and the new day could not be picked (found
  // in a review of the whole code). It is looked at every minute while the
  // list is on show, and the list draws again once the day changed.
  let today = app.today();
  // The day picked in the calendar, if any: the list then shows that day.
  let picked: string | null = null;
  // The part of the list on show, and how many rides a part holds.
  let page = 0;
  let perPage = perPageOnPhone;
  let book = client.book();

  // The day of the week above the date, as in the prototype.
  let lead = dayLead(locale, today);

  // After a ride went or came back: the list and the days of the calendar.
  // The list may follow a ride, to the part that holds it.
  const redraw = (follow: string | null = null) => {
    book = client.book();
    counts = perDay();
    rides.show([rideList(follow)]);
    grid.refresh();
    showMonth();
  };

  // The month beside the list, where three columns fit (wish (d),
  // Beslissingen 2026-12-30): the month the calendar shows, in four tiles
  // worked out as Statistieken works them out, never estimated, and a link
  // there. Where two columns fit, or one, nothing more: a laptop and a phone
  // keep the page they had.
  let calendarMonth = today.slice(0, 7);
  let threeColumns = false;
  // Whether the list and the calendar stand side by side; unknown at first.
  let shownSideBySide: boolean | null = null;
  const month = region([]);
  const monthName = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  const shownIn = ["total-time", "total-distance", "on-time"];
  function monthCard(): HTMLElement {
    const name = monthName.format(new Date(`${calendarMonth}-01T12:00:00Z`));
    const ofMonth = book.rides.filter((ride) => ride.service_date.startsWith(`${calendarMonth}-`));
    const toStats = link({ label: t("rides.month.more"), href: statsAddress });
    monthControls.set("stats", toStats);
    const more = text([toStats]);
    if (ofMonth.length === 0) return card({ title: name, children: [text(t("rides.month.none", { month: name }), { soft: true }), more] });
    const facts = tileFacts(app, book, ofMonth);
    return card({
      title: name,
      children: [
        tileGrid(
          [
            tile({ label: t("rides.month.rides"), value: String(ofMonth.length) }),
            ...statTiles.filter((module) => shownIn.includes(module.id)).map((module) => statTile(module, facts)),
          ],
          { across: 2 },
        ),
        more,
      ],
    });
  }
  // The link to Statistieken is a new element each time the month is drawn,
  // as after a write of another screen: the keyboard stays on it (CodeRabbit
  // on #106). A focus elsewhere is left alone.
  const monthControls = new Map<string, HTMLElement>();
  function showMonth(): void {
    keepingFocus(
      () => monthControls,
      () => {
        monthControls.clear();
        month.show(threeColumns ? [monthCard()] : []);
      },
    );
  }

  // A write of another screen may end while this list is on show: a ride
  // kept in a form that was left before its answer came. The list read the
  // account before that, so it draws again when the book changes, for as
  // long as it is the screen on show.
  // Every control of the list is a new element then, so the keyboard stays
  // on the control it was on, by what that control is for (controls below),
  // and the list leafs to the part that holds its ride.
  followBook(client, still, () => keepingFocus(() => controls, (held) => redraw(held?.split(" ")[0])));
  const everyMinute = setInterval(() => {
    if (!still()) return void clearInterval(everyMinute);
    if (app.today() === today) return;
    today = app.today();
    lead = dayLead(locale, today);
    keepingFocus(() => controls, (held) => redraw(held?.split(" ")[0]));
  }, 60_000);
  // The controls of the list on show, each by the id of its ride and what it
  // does; those that are of no ride by their own name.
  const controls = new Map<string, HTMLElement>();

  // What changed elsewhere since the list loaded, as after a wipe that was
  // refused because another device changed the ride. It says whether the
  // list on show is the new one; null for someone who went elsewhere
  // meanwhile, or whose session is gone.
  async function reload(): Promise<boolean | null> {
    const read = await readBook(app, still);
    if (read) redraw();
    return read;
  }

  // Wiping a ride and bringing it back, as every list does (wipe-undo.ts).
  // No screen shows wiped rides: an undo that failed and may still go
  // through is offered again from its message, the only way back to the
  // note the wipe took (part 2).
  const rideCount = (counts: Counts<"ride"> | undefined) => counts?.get("ride") ?? 0;
  const wipes = wipeUndo<"ride">({
    app,
    still,
    redraw: (held) => redraw(held?.split(" ")[0] ?? null),
    reload,
    controls: () => controls,
    within: () => rides.root,
    // A full day or a departure that is taken, as in the form.
    explain: async (code) => {
      const rule = rideRuleOf(code);
      if (rule) await explainRule(app, rule);
    },
    words: {
      wiped: (counts) => counted(t, "rides.wiped", rideCount(counts)),
      restored: (counts) => counted(t, "rides.restored", rideCount(counts)),
      wipeUnsure: () => t("rides.wipeUnknown"),
      wipeConflict: (_kind, loaded) => t(loaded ? "rides.wipeConflict" : "rides.wipeConflictNotLoaded"),
      wipeFailed: () => t("rides.wipeFailed"),
      notBack: (_kind, reason, loaded) => {
        switch (reason) {
          case "unsure":
            return t("rides.undoUnknown");
          case "notNow":
            return t("rides.undoNotNow");
          case "conflict":
            return t(loaded ? "rides.undoConflict" : "rides.undoConflictNotLoaded");
          case "gone":
          case "waits":
            return t(loaded ? "rides.undoGone" : "rides.undoGoneNotLoaded");
          case "refused":
            return t("rides.undoRefused");
        }
      },
      // What an undo of more rides says is the same on every list
      // (wipe-undo.ts); these are its words for the rides.
      many: (counts) => ridesText(t, rideCount(counts)),
      reloaded: (loaded) => t(loaded ? "rides.undoTail.loaded" : "rides.undoTail.notLoaded"),
    },
  });

  // The answer holds nothing of the ride, not even its note: an undo writes
  // it as this list had it, on the version of its own wipe (Codex on #77).
  async function wipeRide(ride: Ride): Promise<Wiped<"ride">> {
    const gone = await client.wipeRide(ride);
    const tombstone: Ride = { ...ride, version: gone.version, deleted: true };
    return {
      kind: "ride",
      bringBack: async () => {
        await client.putRide(tombstone.id, { ...rideValues(tombstone), base_version: tombstone.version });
      },
    };
  }

  function rideRow(ride: Ride): HTMLLIElement {
    const stop = (id: string) => stopNameOf(t, book, id);
    // The ride as every list shows it (rideSummary): its title, and its
    // facts with the product it was logged with, also once that is wiped.
    const { title, facts } = rideSummary(app, book, ride);
    // Which ride each action is for, for a screen reader: its day and its
    // time, which no other ride of the account shares, or else its stops
    // (L7 of the UI review of 3.9a).
    const day = formatDay(ride.service_date, locale);
    const which =
      ride.planned_departure === null
        ? t("rides.named.between", { day, from: stop(ride.from_stop_id), to: stop(ride.to_stop_id) })
        : t("rides.named.at", { day, time: ride.planned_departure });
    const wipeButton = rowButton({
      label: t("list.wipe"),
      name: t("rides.named.wipe", { ride: which }),
      onClick: (event) => void wipes.wipe("ride", ride.id, () => wipeRide(ride), wipeButton, event),
    });
    const [back, edit] = [
      rowLink({ label: t("rides.return"), name: t("rides.named.return", { ride: which }), href: `${newRideAddress}?return=${ride.id}` }),
      rowLink({ label: t("list.edit"), name: t("rides.named.edit", { ride: which }), href: `${editRideAddress}?id=${ride.id}` }),
    ];
    controls.set(`${ride.id} return`, back).set(`${ride.id} edit`, edit).set(`${ride.id} wipe`, wipeButton);
    return listRow({
      lead: lead(ride.service_date),
      title,
      meta: { inline: factsLine(facts) },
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
        ? emptyState({ title: t("rides.empty.title"), text: t("rides.empty.text"), action: { label: t("rides.new"), href: newRideAddress }, level: 3 })
        : emptyState({ title: t("rides.emptyDay.title"), text: t("rides.emptyDay.text"), level: 3 });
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
      focusStays(by < 0 ? pages?.previous : pages?.next, by < 0 ? pages?.next : pages?.previous);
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
    today: () => today,
    min: firstRideDay,
    max: () => today,
    locale,
    labels: { previousMonth: t("date.previousMonth"), nextMonth: t("date.nextMonth") },
    // The month beside the list follows the month on show.
    onMonth: (shown) => {
      calendarMonth = shown;
      showMonth();
    },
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
      columns([rides.root, card({ title: t("rides.calendar"), children: [grid.root] }), month.root], {
        // Side by side there is room: eight rides at a time, and the month
        // before in the calendar. On a phone neither, to keep the page short.
        // Where three columns fit, the month beside them. The list and the
        // calendar are drawn anew only when they change: from three columns
        // to two the list keeps its part and the keyboard (CodeRabbit on #106).
        onColumns: (count) => {
          const sideBySide = count > 1;
          if (sideBySide !== shownSideBySide) {
            shownSideBySide = sideBySide;
            perPage = sideBySide ? perPageSideBySide : perPageOnPhone;
            page = 0;
            rides.show([rideList()]);
            grid.setPrevious(sideBySide);
          }
          threeColumns = count > 2;
          showMonth();
        },
      }),
    ],
    mainAction: { label: t("rides.new"), href: newRideAddress },
    ...frame,
  });
}

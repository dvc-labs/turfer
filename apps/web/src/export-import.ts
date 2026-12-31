// Export and import at /app/export (step 3.8). The export hands the visitor
// the account's own file to keep. An import reads a file the visitor picks,
// shows first what it will do (the preview of the server), asks at each ride
// the account has at that departure which of the two to keep, and writes
// only then, in one transaction on the server. What a client must do is in
// api/client.md, part 10, in turfer-ops.
import { type ExportFile, type ImportCounts, type ImportPreview, type ImportResult, firstRideDay, importedText, noteAfterImport, parseExport } from "@turfer/core";
import { type Countable, type Key, counted, formatDay } from "@turfer/i18n";
import { type FailureCode, failureOf, passName } from "./api.ts";
import { sayWrite } from "./components/write-message.ts";
import { notKeptText } from "./form-save.ts";
import type { App, Still } from "./app.ts";
import { lineNumberOf, stopNameOf } from "./book-text.ts";
import { button, buttonRow, setBusy, setKind } from "./components/button.ts";
import { card } from "./components/card.ts";
import { choiceGroup } from "./components/choice-group.ts";
import { fileButton, setFileBusy } from "./components/file-button.ts";
import { list, listRow } from "./components/list.ts";
import { loadingState } from "./components/loading-state.ts";
import { renderPage } from "./components/page.ts";
import { saveFile } from "./components/save-file.ts";
import { subheading } from "./components/section.ts";
import { columns, region, stack, text } from "./components/text.ts";
import { showToast } from "./components/toast.ts";
import { loadScreen } from "./load-screen.ts";
import { type Outcome, outcomeOf } from "./outcome.ts";
import { factsLine, rideFacts, rideSummary, rideTitle, ridesText } from "./ride-text.ts";
import { ridesAddress } from "./rides.ts";

export { exportAddress } from "./addresses.ts";

type T = App["t"];

export async function showExportImport(app: App, still: Still): Promise<void> {
  const { t, client } = app;
  await app.session.open(still, async (frame) => {
    document.title = t("export.title");
    const page = (content: Node[]) => renderPage(t, { title: { text: t("export.heading"), label: t("rides.heading") }, back: ridesAddress, content, ...frame });
    if (!(await loadScreen(app, still, { read: () => client.load(), page, waiting: "export.loading", unreachable: "export.unreachable" }))) return;
    // Two cards side by side, each with its own action: the import's comes
    // at the end of its card, once a preview says it writes something
    // (Beslissingen, 2026-12-25). The screen has no main action of its own.
    page([columns([exportCard(app, still), importCard(app, still)])]);
  });
}

function exportCard(app: App, still: Still): HTMLElement {
  const { t, client } = app;
  const save: HTMLButtonElement = button({
    label: t("export.save.button"),
    kind: "secondary",
    onClick: () => {
      void (async () => {
        setBusy(save, true);
        let file: ExportFile;
        try {
          file = await client.exportFile();
        } catch (error) {
          if (!still()) return;
          setBusy(save, false);
          // What the answer means comes from the one table (outcome.ts): a
          // newer build answered with a file this page cannot read, and a
          // new load of the page makes it.
          const outcome = outcomeOf(failureOf(error));
          if (outcome === "signedOut") app.session.expired();
          else showToast({ kind: "error", text: t(outcome === "updated" ? "app.outdated" : "export.save.failed"), close: t("message.close") });
          return;
        }
        if (!still()) return;
        setBusy(save, false);
        saveFile({ name: `turfer-export-${app.today()}.json`, text: JSON.stringify(file, null, 1) });
        showToast({ kind: "success", text: t("export.save.done"), close: t("message.close") });
      })();
    },
  });
  return card({ title: t("export.save.title"), children: [text(t("export.save.text")), buttonRow(save)] });
}

// The words for a refusal of an import, by its code. Each says that nothing
// was read in: the server refused the whole import. A refusal without words
// of its own says the same in general words (export.import.refused): what
// it means comes from outcomeOf, never from whether a code has words here.
// The screen shows sign-in for a session that is gone, so it has no words
// for it (form-save.ts).
const refusals: Partial<Record<FailureCode, Key>> = {
  import_file_invalid: "export.import.damaged",
  import_version_unsupported: "export.import.newer",
  line_limit_reached: "export.import.limit.lines",
  stop_limit_reached: "export.import.limit.stops",
  route_limit_reached: "export.import.limit.routes",
  segment_limit_reached: "export.import.limit.segments",
  route_too_long: "export.import.routeTooLong",
  payload_too_large: "export.import.tooLarge",
  server_busy: "export.import.busy",
};

function importCard(app: App, still: Still): HTMLElement {
  const { t, client } = app;
  const preview = region([]);
  // What became of a preview or an import, by its outcome; a file that
  // cannot be read here is refused before anything is sent.
  const fail = (text: string, outcome: Exclude<Outcome, "kept"> = "refused") => sayWrite({ outcome, text, close: t("message.close"), still });
  // Each file picked gets the next number. What comes back for an earlier
  // one, later than a newer pick, changes nothing on the screen.
  let picks = 0;
  const current = (pick: number) => still() && pick === picks;

  // What the server says an import of the file does, with the account read
  // again after it: the rides shown are at least as new as the versions the
  // preview names, so a choice never replaces a ride the Turfer did not see.
  async function previewOf(file: unknown, pick: number, said?: Key) {
    let result: ImportPreview;
    try {
      result = await client.previewImport(file, []);
      if (!current(pick)) return;
      await client.load();
    } catch (error) {
      if (!current(pick)) return;
      const code = failureOf(error);
      const outcome = outcomeOf(code);
      if (outcome === "signedOut") {
        app.session.expired();
        return;
      }
      preview.show([]);
      // A newer build answered: this page cannot read what it says, and a
      // new load of the page can (build.ts). After an import without an
      // answer the file may be in: a preview that cannot come either says
      // nothing about that, and the screen still says what it does not know.
      // A refusal without words of its own is no connection that failed:
      // trying again changes nothing.
      const unknown = said === "export.import.unknown" ? "export.import.unknownUnreachable" : null;
      // After an import without an answer, a refusal of the preview says
      // nothing of that import either, also one with words of its own: a
      // preview that found no room (server_busy) said that nothing was read
      // in, while the import, likely the one that still held the place, may
      // be in (CodeRabbit on the repair).
      if (unknown) {
        fail(t(unknown), "unsure");
        return;
      }
      fail(notKeptText(t, { code, outcome }, { unsure: "export.import.unreachable", refused: "export.import.refused", codes: refusals }), outcome);
      return;
    }
    if (!current(pick)) return;
    preview.show(drawPreview(file, pick, result));
    if (said) fail(t(said), said === "export.import.unknown" ? "unsure" : "conflict");
  }

  function drawPreview(file: unknown, pick: number, result: ImportPreview) {
    // The file as the import writes it, without the control characters and
    // marks that turn text (importedText): the server plans on that, so the
    // preview shows what will come in. The server answered, so it is whole.
    const read = importedText(file as ExportFile) ?? (file as ExportFile);
    const fileRides = new Map(read.rides.map((ride) => [ride.id, ride]));
    const book = client.book();
    const lineOfBook = (id: string) => lineNumberOf(t, book, id);
    const stopOfBook = (id: string) => stopNameOf(t, book, id);
    const lineOfFile = (id: string) => read.lines.find((line) => line.id === id);
    // The route of a ride, by its first and last stop and its length. Two
    // rides that differ only in their route must not look alike: where the
    // ends and the length of two routes are the same and their stops are
    // not, every stop is named (inFull).
    const stopNames = (stopIds: readonly string[] | undefined, stopName: (id: string) => string) => (stopIds ?? []).map(stopName);
    const routeText = (names: readonly string[], inFull = false) =>
      names.length === 0
        ? []
        : inFull
          ? [t("export.conflict.routeAlong", { stops: names.join(", ") })]
          : [t("export.conflict.route", { from: names[0]!, to: names.at(-1)!, stops: counted(t, "count.stops", names.length) })];
    const bookRoute = (id: string | null) => (id === null ? undefined : book.routes.find((route) => route.id === id)?.stop_ids);
    const fileRoute = (id: string | null) => (id === null ? undefined : read.routes.find((route) => route.id === id)?.stop_ids);
    const stopOfFile = (id: string) => stopNameOf(t, read, id);

    // At each ride of the account the file has another ride for: keep the
    // account's, unless the Turfer chooses the file's. The import is red
    // while a ride of the file replaces one of the account's.
    const keep = new Map<string, number>();
    const paint = () => setKind(go, keep.size > 0 ? "danger" : "primary");
    const conflicts = result.conflicts.map((conflict) => {
      const known = client.ride(conflict.ride_id);
      const mine = known && !known.deleted ? known : undefined;
      // The ride of the account as the list of rides shows it, from the book
      // this preview read once.
      const mineShown = mine ? rideSummary(app, book, mine) : undefined;
      const theirs = fileRides.get(conflict.file_ride_id);
      const when = theirs ?? mine;
      // The stops of the route of each ride, as the import would leave them.
      const mineRoute = mine ? stopNames(bookRoute(mine.route_id), stopOfBook) : [];
      const theirRoute =
        !theirs || conflict.without_route
          ? []
          : conflict.account.route_id !== null
            ? stopNames(bookRoute(conflict.account.route_id), stopOfBook)
            : stopNames(fileRoute(theirs.route_id), stopOfFile);
      const inFull = routeText(mineRoute).join() === routeText(theirRoute).join() && mineRoute.join("\n") !== theirRoute.join("\n");
      const at = when ? { day: formatDay(when.service_date, app.locale), time: when.planned_departure ?? "" } : { day: "", time: "" };
      return card({
        children: [
          subheading(t("export.conflict.when", at)),
          mineShown
            ? stack([
                text([t("export.conflict.mine"), " ", ...mineShown.title]),
                text(factsLine([...mineShown.facts, ...routeText(mineRoute, inFull)]), { soft: true }),
              ])
            : null,
          theirs
            ? stack([
                // As the import would write it: a line, a stop or a route
                // that lands on one of the account's is that row as the
                // account has it now; one that comes new is the file's.
                text([
                  t("export.conflict.file"),
                  " ",
                  ...rideTitle(t, {
                    line: conflict.account.line_id !== null ? lineOfBook(conflict.account.line_id) : (lineOfFile(theirs.line_id)?.public_number ?? t("rides.unknown")),
                    colour: conflict.account.line_id !== null ? book.colours.get(conflict.account.line_id) : (lineOfFile(theirs.line_id)?.color ?? undefined),
                    from: conflict.account.from_stop_id !== null ? stopOfBook(conflict.account.from_stop_id) : stopOfFile(theirs.from_stop_id),
                    to: conflict.account.to_stop_id !== null ? stopOfBook(conflict.account.to_stop_id) : stopOfFile(theirs.to_stop_id),
                  }),
                ]),
                // A route or a product that cannot come along is said to
                // stay behind, never shown.
                text(
                  factsLine([
                    ...rideFacts(
                      app,
                      // A note the file could not open says nothing: the
                      // account's note stays.
                      { ...theirs, note: noteAfterImport(theirs, mine) },
                      // A product comes along only when the account has it,
                      // so its name is the account's.
                      conflict.without_product || theirs.wallet_item_id === null ? undefined : passName(client.product(theirs.wallet_item_id)),
                    ),
                    ...(conflict.without_route ? [t("export.conflict.withoutRoute")] : routeText(theirRoute, inFull)),
                    ...(conflict.without_product ? [t("export.conflict.withoutProduct")] : []),
                  ]),
                  { soft: true },
                ),
              ])
            : null,
          choiceGroup({
            legend: t("export.conflict.legend", at),
            name: `keep-${conflict.ride_id}`,
            options: [
              { value: "mine", label: t("export.conflict.keepMine") },
              { value: "file", label: t("export.conflict.keepFile"), tone: "danger" },
            ],
            value: "mine",
            onChange: (value) => {
              if (value === "file") keep.set(conflict.ride_id, conflict.version);
              else keep.delete(conflict.ride_id);
              paint();
            },
          }),
        ],
      });
    });

    const { counts } = result;
    const writes = counts.rides.added + result.conflicts.length + networkAdded(counts) > 0;
    const fallsAway = counts.rides.before_first_day + counts.rides.in_future + counts.rides.day_full + counts.rides.unclear + networkUnclear(counts) > 0;
    const go: HTMLButtonElement = button({
      label: t("export.import.button"),
      onClick: () => {
        void (async () => {
          setBusy(go, true);
          // No other file comes in while this one is written.
          setFileBusy(picker, true);
          const choices = [...keep].map(([ride_id, version]) => ({ ride_id, version }));
          let done: ImportResult;
          try {
            // On the account the preview looked at: what is written is what
            // is on show here, or nothing.
            done = await client.importFile(file, choices, result.cursor);
          } catch (error) {
            if (!still()) return;
            setFileBusy(picker, false);
            const code = failureOf(error);
            const outcome = outcomeOf(code);
            if (outcome === "signedOut") {
              app.session.expired();
              return;
            }
            // No answer came: the import may have been written. Or the
            // account changed since the preview: nothing was written, and
            // what the preview showed is no longer what an import does. Read
            // again and show what the import does now, with every choice back
            // on the account's ride.
            if (outcome === "unsure" || code === "version_conflict") {
              preview.show([loadingState(t("export.import.reading"))]);
              await previewOf(file, pick, code === "version_conflict" ? "export.import.changed" : "export.import.unknown");
              return;
            }
            // A newer build answered: the import is in, and this page cannot
            // read what it says (build.ts). It stops here, and says to load
            // the page anew. Any other refusal wrote nothing, whatever its
            // code.
            setBusy(go, false);
            fail(notKeptText(t, { code, outcome }, { unsure: "export.import.unreachable", refused: "export.import.refused", codes: refusals }), outcome);
            return;
          }
          if (!still()) return;
          setFileBusy(picker, false);
          // Said on the list of rides, where the import goes.
          sayWrite({ outcome: "kept", text: doneText(t, done.counts), close: t("message.close"), still, goes: () => app.go(ridesAddress) });
        })();
      },
    });
    return [
      subheading(t("export.preview.title")),
      list({ items: countLines(t, app.locale, counts).map((line) => listRow({ title: line })), label: t("export.preview.title") }),
      writes ? null : text(t(fallsAway ? "export.preview.nothingAdded" : "export.preview.nothing")),
      conflicts.length > 0 ? subheading(t("export.conflict.title")) : null,
      ...conflicts,
      writes ? buttonRow(go) : null,
    ].filter((node): node is HTMLElement => node !== null);
  }

  const picker = fileButton({
    label: t("export.import.pick"),
    name: "import",
    accept: ".json,application/json",
    onPick: (picked) => {
      const pick = ++picks;
      void (async () => {
        preview.show([loadingState(t("export.import.reading"))]);
        let content: string;
        try {
          content = await picked.text();
        } catch {
          if (!current(pick)) return;
          preview.show([]);
          fail(t("export.import.damaged"));
          return;
        }
        if (!current(pick)) return;
        // Read here first: what is wrong with a file is said before anything
        // is sent.
        const reading = parseExport(content);
        if (!reading.ok) {
          preview.show([]);
          fail(t(reading.reason === "newer" ? "export.import.newer" : reading.reason === "damaged" ? "export.import.damaged" : "export.import.notTurfer"));
          return;
        }
        await previewOf(reading.file, pick);
      })();
    },
  });

  return card({ title: t("export.import.title"), children: [text(t("export.import.text")), buttonRow(picker), preview.root] });
}

const networkAdded = ({ lines, stops, routes, segments, line_colors }: ImportCounts) =>
  lines.added + stops.added + routes.added + segments.added + line_colors.added;

const networkUnclear = ({ lines, stops, routes, segments }: ImportCounts) => lines.unclear + stops.unclear + routes.unclear + segments.unclear;

// What the preview says, one line each, only what is more than none.
function countLines(t: T, locale: App["locale"], counts: ImportCounts): string[] {
  const { rides } = counts;
  const lines: [number, Countable, Record<string, string>?][] = [
    [rides.added, "export.preview.rides.added"],
    [rides.present, "export.preview.rides.present"],
    [rides.kept + rides.replaced, "export.preview.rides.conflict"],
    [rides.before_first_day, "export.preview.rides.beforeFirstDay", { day: formatDay(firstRideDay, locale) }],
    [rides.in_future, "export.preview.rides.inFuture"],
    [rides.day_full, "export.preview.rides.dayFull"],
    [rides.unclear, "export.preview.rides.unclear"],
    [counts.lines.added, "export.preview.lines"],
    [counts.stops.added, "export.preview.stops"],
    [counts.routes.added, "export.preview.routes"],
    [counts.segments.added, "export.preview.segments"],
    [counts.line_colors.added, "export.preview.colours"],
    [networkUnclear(counts), "export.preview.unclear"],
    [counts.rides_without_route, "export.preview.withoutRoute"],
    [counts.rides_without_product, "export.preview.withoutProduct"],
    [counts.wallet_not_read, "export.preview.wallet"],
  ];
  return lines.filter(([count]) => count > 0).map(([count, key, values]) => counted(t, key, count, values));
}

// What the import did, said once it is done: what came in, rides first.
function doneText(t: T, counts: ImportCounts): string {
  const parts = [
    counts.rides.added > 0 ? t("export.done.added", { what: ridesText(t, counts.rides.added) }) : null,
    counts.rides.replaced > 0 ? t("export.done.replaced", { rides: ridesText(t, counts.rides.replaced) }) : null,
    ...(
      [
        [counts.lines.added, "count.lines"],
        [counts.stops.added, "count.stops"],
        [counts.routes.added, "count.routes"],
        [counts.segments.added, "count.segments"],
      ] as const
    ).map(([count, key]) => (count > 0 ? t("export.done.added", { what: counted(t, key, count) }) : null)),
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? t("export.done.text", { parts: parts.join(", ") }) : t("export.done.nothing");
}

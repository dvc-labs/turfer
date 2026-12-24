// Export and import at /app/export (step 3.8). The export hands the visitor
// the account's own file to keep. An import reads a file the visitor picks,
// shows first what it will do (the preview of the server), asks at each ride
// the account has at that departure which of the two to keep, and writes
// only then, in one transaction on the server. What a client must do is in
// api/client.md, part 10, in turfer-ops.
import { type ExportFile, type ImportCounts, type ImportResult, type Ride, firstRideDay, parseExport } from "@turfer/core";
import { type Key, formatDay } from "@turfer/i18n";
import { type FailureCode, failureOf } from "./api.ts";
import type { App, Still } from "./app.ts";
import { button, buttonRow, setBusy } from "./components/button.ts";
import { card } from "./components/card.ts";
import { choiceGroup } from "./components/choice-group.ts";
import { fileButton } from "./components/file-button.ts";
import { list, listRow } from "./components/list.ts";
import { loadingState } from "./components/loading-state.ts";
import { renderPage } from "./components/page.ts";
import { saveFile } from "./components/save-file.ts";
import { subheading } from "./components/section.ts";
import { columns, region, sign, stack, text } from "./components/text.ts";
import { showToast } from "./components/toast.ts";
import { ridesAddress } from "./rides.ts";
import { ridesText } from "./ride-text.ts";

export { exportAddress } from "./addresses.ts";

type T = App["t"];

export async function showExportImport(app: App, still: Still): Promise<void> {
  const { t, client } = app;
  await app.session.open(still, async (frame) => {
    document.title = t("export.title");
    const page = (content: Node[], mainAction?: MainAction) =>
      renderPage(t, { title: { text: t("export.heading"), label: t("rides.heading") }, back: ridesAddress, content, ...(mainAction ? { mainAction } : {}), ...frame });
    page([loadingState(t("export.loading"))]);
    try {
      // The rides of the account, to show beside a ride of the file.
      await client.load();
    } catch (error) {
      if (!still()) return;
      if (failureOf(error) === "unauthenticated") app.session.expired();
      else page([text(t("export.unreachable"))]);
      return;
    }
    if (!still()) return;
    // Both cards stay; the import is the main action of the screen, in its
    // place after the content, once a preview says it writes something.
    const both: Node[] = [];
    const show = (mainAction?: MainAction) => page(both, mainAction);
    both.push(columns([exportCard(app, still), importCard(app, still, show)]));
    show();
  });
}

type MainAction = { label: string; onClick: (button: HTMLButtonElement) => void };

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
          if (failureOf(error) === "unauthenticated") app.session.expired();
          else showToast({ kind: "error", text: t("export.save.failed"), close: t("message.close") });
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

// The words for a refusal of an import, by its code.
const refusals: Partial<Record<FailureCode, Key>> = {
  import_file_invalid: "export.import.damaged",
  import_version_unsupported: "export.import.newer",
  line_limit_reached: "export.import.limit.lines",
  stop_limit_reached: "export.import.limit.stops",
  route_limit_reached: "export.import.limit.routes",
  segment_limit_reached: "export.import.limit.segments",
  route_too_long: "export.import.routeTooLong",
};

function importCard(app: App, still: Still, show: (mainAction?: MainAction) => void): HTMLElement {
  const { t, client } = app;
  const preview = region([]);
  const fail = (key: Key) => showToast({ kind: "error", text: t(key), close: t("message.close") });

  // A file that was read, and what the server says an import of it does.
  async function previewOf(file: unknown) {
    let result: ImportResult;
    try {
      result = await client.previewImport(file, []);
    } catch (error) {
      if (!still()) return;
      const code = failureOf(error);
      if (code === "unauthenticated") {
        app.session.expired();
        return;
      }
      preview.show([]);
      show();
      fail(refusals[code] ?? "export.import.unreachable");
      return;
    }
    if (!still()) return;
    const { content, mainAction } = drawPreview(file, result);
    preview.show(content);
    show(mainAction);
  }

  function drawPreview(file: unknown, result: ImportResult): { content: Node[]; mainAction?: MainAction } {
    const read = file as ExportFile;
    const fileRides = new Map(read.rides.map((ride) => [ride.id, ride]));
    // At each ride of the account the file has another ride for: keep mine,
    // unless the Turfer chooses the file's.
    const keep = new Map<string, number>();
    const conflicts = result.conflicts.map((conflict) => {
      const mine = client.ride(conflict.ride_id);
      const theirs = fileRides.get(conflict.file_ride_id);
      const when = theirs ?? mine;
      return stack([
        text(when ? t("export.conflict.when", { day: formatDay(when.service_date, app.locale), time: when.planned_departure ?? "" }) : "", { soft: true }),
        text([t("export.conflict.mine"), " ", ...(mine ? rideLine(t, mine, bookNames(app)) : [])]),
        text([t("export.conflict.file"), " ", ...(theirs ? rideLine(t, theirs, fileNames(read)) : [])]),
        choiceGroup({
          legend: t("export.conflict.legend"),
          name: `keep-${conflict.ride_id}`,
          options: [
            { value: "mine", label: t("export.conflict.keepMine") },
            { value: "file", label: t("export.conflict.keepFile") },
          ],
          value: "mine",
          onChange: (value) => {
            if (value === "file") keep.set(conflict.ride_id, conflict.version);
            else keep.delete(conflict.ride_id);
          },
        }),
      ]);
    });

    const items = countLines(t, app.locale, result.counts);
    const writes = result.counts.rides.added + result.conflicts.length + networkAdded(result.counts) > 0;
    const go: MainAction = {
      label: t("export.import.button"),
      onClick: (button) => {
        void (async () => {
          setBusy(button, true);
          const choices = [...keep].map(([ride_id, version]) => ({ ride_id, version }));
          let done: ImportResult;
          try {
            done = await client.importFile(file, choices);
          } catch (error) {
            if (!still()) return;
            setBusy(button, false);
            const code = failureOf(error);
            if (code === "unauthenticated") {
              app.session.expired();
            } else if (code === "version_conflict") {
              // The account changed after the preview: read it again, and show
              // what the import does now.
              await client.load().catch(() => undefined);
              if (!still()) return;
              fail("export.import.changed");
              await previewOf(file);
            } else {
              fail(refusals[code] ?? "export.import.unreachable");
            }
            return;
          }
          if (!still()) return;
          app.go(ridesAddress);
          showToast({ kind: "success", text: doneText(t, done.counts), close: t("message.close") });
        })();
      },
    };
    const content = [
      subheading(t("export.preview.title")),
      list({ items: items.map((item) => listRow({ title: item })), label: t("export.preview.title") }),
      writes ? null : text(t("export.preview.nothing")),
      conflicts.length > 0 ? subheading(t("export.conflict.title")) : null,
      ...conflicts,
    ].filter((node): node is HTMLElement => node !== null);
    return writes ? { content, mainAction: go } : { content };
  }

  const picker = fileButton({
    label: t("export.import.pick"),
    name: "import",
    accept: ".json,application/json",
    onPick: (picked) => {
      void (async () => {
        preview.show([loadingState(t("export.import.reading"))]);
        show();
        let content: string;
        try {
          content = await picked.text();
        } catch {
          if (!still()) return;
          preview.show([]);
          fail("export.import.damaged");
          return;
        }
        if (!still()) return;
        // Read here first: what is wrong with a file is said before anything
        // is sent.
        const reading = parseExport(content);
        if (!reading.ok) {
          preview.show([]);
          fail(reading.reason === "newer" ? "export.import.newer" : reading.reason === "damaged" ? "export.import.damaged" : "export.import.notTurfer");
          return;
        }
        await previewOf(reading.file);
      })();
    },
  });

  return card({ title: t("export.import.title"), children: [text(t("export.import.text")), buttonRow(picker), preview.root] });
}

// The names a ride points at: in the account, or in the file.
interface Names {
  line: (id: string) => string;
  stop: (id: string) => string;
}

function bookNames({ t, client }: App): Names {
  const book = client.book();
  return {
    line: (id) => book.lines.find((line) => line.id === id)?.public_number ?? t("rides.unknown"),
    stop: (id) => book.stops.find((stop) => stop.id === id)?.name ?? t("rides.unknown"),
  };
}

function fileNames(file: ExportFile): Names {
  return {
    line: (id) => file.lines.find((line) => line.id === id)?.public_number ?? "",
    stop: (id) => file.stops.find((stop) => stop.id === id)?.name ?? "",
  };
}

type RideShown = Pick<Ride, "line_id" | "from_stop_id" | "to_stop_id" | "planned_departure" | "planned_arrival" | "departure_delay_min" | "arrival_delay_min" | "detour" | "vehicle_number" | "note">;

const delayed = (time: string | null, delay: number | null) => (time === null ? "" : delay ? `${time} (${delay > 0 ? "+" : ""}${String(delay)})` : time);

// A ride as one line: its line, its stops, its times, and what else it
// holds, so that two rides at one departure show how they differ.
function rideLine(t: T, ride: RideShown, names: Names): (Node | string)[] {
  const times = [delayed(ride.planned_departure, ride.departure_delay_min), delayed(ride.planned_arrival, ride.arrival_delay_min)].filter(Boolean).join(" – ");
  const extras = [
    times,
    ride.detour ? t("export.conflict.detour") : "",
    ride.vehicle_number ? t("export.conflict.vehicle", { number: ride.vehicle_number }) : "",
    ride.note ? t("export.conflict.note", { note: ride.note }) : "",
  ].filter(Boolean);
  return [
    t("rides.line", { line: names.line(ride.line_id) }),
    ` · ${names.stop(ride.from_stop_id)} `,
    sign("→", t("rides.to")),
    ` ${names.stop(ride.to_stop_id)}`,
    ...extras.map((extra) => ` · ${extra}`),
  ];
}

// A key with a form for one and a form for more.
const counted = (t: T, key: string, count: number, values: Record<string, string> = {}) => t(`${key}.${count === 1 ? "one" : "other"}` as Key, { count, ...values });

const networkAdded = ({ lines, stops, routes, segments, line_colors }: ImportCounts) =>
  lines.added + stops.added + routes.added + segments.added + line_colors.added;

// What the preview says, one line each, only what is more than none.
function countLines(t: T, locale: App["locale"], counts: ImportCounts): string[] {
  const { rides } = counts;
  const unclear = counts.lines.unclear + counts.stops.unclear + counts.routes.unclear + counts.segments.unclear;
  const lines: [number, string, Record<string, string>?][] = [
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
    [unclear, "export.preview.unclear"],
    [counts.rides_without_route, "export.preview.withoutRoute"],
    [counts.rides_without_product, "export.preview.withoutProduct"],
    [counts.wallet_not_read, "export.preview.wallet"],
  ];
  return lines.filter(([count]) => count > 0).map(([count, key, values]) => counted(t, key, count, values));
}

// What the import did, said once it is done.
function doneText(t: T, { rides }: ImportCounts): string {
  const parts = [t("export.done.added", { rides: ridesText(t, rides.added) })];
  if (rides.replaced > 0) parts.push(t("export.done.replaced", { rides: ridesText(t, rides.replaced) }));
  return t("export.done.text", { parts: parts.join(", ") });
}

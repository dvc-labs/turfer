// The route maker, at /app/routes/new and /app/routes/edit: the line of the
// route, its colour, the stops in order, and between two stops the distance
// and the duration of their segment, as in the prototype. A stop moves with
// up and down; there is no dragging. A segment belongs to its two stops, not
// to the route: every line that runs between them shares it, so what is
// typed here shows on their routes too, and a pair that has a segment shows
// it as soon as its stops stand next to each other. Nothing is ever worked
// out: a segment that nobody typed stays empty and says so.
//
// One main action, the main action of the page, keeps everything at once, in
// this order: the line, the stops that are new, the colour, the route, and
// the segments that changed. Adding a stop is a step on the way: a form of
// its own, beside the stops on a wide screen and above them on a phone.
// The rules of api/client.md hold: each id is made once and kept over every
// try, a write names the version the screen saw, what the visitor did not
// change is not written, and a name that fits more than one stop is asked,
// never guessed.
import {
  type Line,
  type Mode,
  type Route,
  type Segment,
  type Stop,
  Uuid,
  lineKey,
  linePalette,
  modes,
  nameKey,
  nameWithoutControls,
  stopPair,
  stretchAlong,
  withoutControls,
} from "@turfer/core";
import { routesAddress } from "./addresses.ts";
import { ApiFailure, failureOf, forgetWiped } from "./api.ts";
import type { App, Still } from "./app.ts";
import { button, setBusy } from "./components/button.ts";
import { card } from "./components/card.ts";
import { choiceGroup, setChoice } from "./components/choice-group.ts";
import { combobox } from "./components/combobox.ts";
import { form, formWide } from "./components/form.ts";
import { lineBadge, setLineColour } from "./components/line-badge.ts";
import { loadingState } from "./components/loading-state.ts";
import { renderPage } from "./components/page.ts";
import { routeStops } from "./components/route-stops.ts";
import { type SegmentFields, segmentFields } from "./components/segment-fields.ts";
import { select } from "./components/select.ts";
import { columns, hint, region, row, setHint, text } from "./components/text.ts";
import { showToast } from "./components/toast.ts";
import { sayWrite } from "./components/write-message.ts";
import { showNotFound } from "./not-found.ts";
import { outcomeOf } from "./outcome.ts";
import { type Failed, pendingWrite } from "./pending-write.ts";
import { routeFacts } from "./route-text.ts";

export const showNewRoute = (app: App, still: Still) => open(app, still, false);
export const showRouteEdit = (app: App, still: Still) => open(app, still, true);

async function open(app: App, still: Still, editing: boolean): Promise<void> {
  const { t, client } = app;
  await app.session.open(still, async (frame) => {
    document.title = editing ? t("routeForm.titleEdit") : t("routeForm.titleNew");
    const page = (heading: string, content: Node, mainAction?: { label: string; onClick: (button: HTMLButtonElement) => void }) =>
      renderPage(t, { title: { text: heading, label: t("routeForm.label") }, content: [content], back: routesAddress, ...(mainAction ? { mainAction } : {}), ...frame });
    const waiting = editing ? t("routeForm.loading") : t("routeForm.headingNew");
    page(editing ? t("routeForm.titleEdit") : waiting, loadingState(t("routeForm.loading")));
    try {
      await client.load();
    } catch (error) {
      if (!still()) return;
      if (failureOf(error) === "unauthenticated") app.session.expired();
      else page(waiting, text(t(outcomeOf(failureOf(error)) === "updated" ? "app.outdated" : "routes.unreachable")));
      return;
    }
    if (!still()) return;
    if (!editing) {
      const maker = draw(app, still, undefined);
      page(t("routeForm.headingNew"), maker.root, maker.save);
      return;
    }
    const id = Uuid.safeParse(new URLSearchParams(app.search()).get("id"));
    const route = id.success ? client.book().routes.find((known) => known.id === id.data) : undefined;
    const line = route ? client.book().lines.find((known) => known.id === route.line_id) : undefined;
    if (!route || !line) return showNotFound(t);
    const maker = draw(app, still, { route, line });
    page(t("routeForm.headingEdit", { line: line.public_number }), maker.root, maker.save);
  });
}

// A stop in the route maker: one that exists, by its id, or one that is new,
// by the name that was typed. The key tells it apart from the others.
interface Entry {
  key: string;
  id: string | null;
  name: string;
}

// The segment of two neighbouring stops, as it was when they first stood
// next to each other here: what the fields started with, and the version to
// write on. A wiped segment starts empty, on the version of its tombstone.
interface Seen {
  version: number;
  live: boolean;
  distance_m: number | null;
  duration_s: number | null;
}

type Place = "end" | "start" | `after ${string}`;

interface Maker {
  root: HTMLElement;
  save: { label: string; onClick: (button: HTMLButtonElement) => void };
}

function draw(app: App, still: Still, editing: { route: Route; line: Line } | undefined): Maker {
  const { t, locale, client } = app;
  const book = () => client.book();
  const listLabels = { toggle: t("list.show") };

  // The line, as the field names it: a bus and a tram may carry one number.
  const linesNumbered = (number: string) => book().lines.filter((line) => lineKey(line.public_number) === lineKey(number));
  let mode: Mode = "bus";
  type ModeNeed = "new" | "both" | null;
  let modeAsked: ModeNeed = null;
  // The line a new route goes on: undefined for a number that is new, null
  // when two lines of one number and one kind fit, which nothing tells apart.
  const lineNamed = (number: string, kind: Mode = mode, asked: boolean = modeAsked !== null): Line | null | undefined => {
    const same = linesNumbered(number);
    const ofKind = same.filter((line) => line.mode === kind);
    const meant = ofKind.length > 0 || asked ? ofKind : same;
    if (meant.length > 1) return null;
    return meant[0];
  };
  const modeNeed = (number: string): ModeNeed => {
    if (number.trim() === "") return null;
    const same = linesNumbered(number);
    if (same.length === 0) return "new";
    return new Set(same.map((known) => known.mode)).size > 1 ? "both" : null;
  };

  const knownLines = [...book().lines]
    .filter((known, at, all) => all.findIndex((other) => lineKey(other.public_number) === lineKey(known.public_number)) === at)
    .sort((a, b) => a.public_number.localeCompare(b.public_number, locale, { numeric: true }));
  const lineField = editing
    ? null
    : combobox({
        label: t("routeForm.line"),
        name: "line",
        options: knownLines.map((known) => known.public_number),
        heading: t("routeForm.yourLines"),
        labels: listLabels,
        placeholder: t("routeForm.linePlaceholder"),
        maxLength: 12,
        value: "",
        onChange: () => lineChanged(),
      });
  // The number of the line as typed, without the control characters and
  // marks that turn text, which the server refuses and nobody sees.
  const lineTyped = () => withoutControls(lineField?.input.value ?? "").trim();
  const modePlace = region();
  const askMode = (asked: ModeNeed) => {
    if (asked === modeAsked) return;
    modeAsked = asked;
    modePlace.show(
      asked
        ? [
            formWide(
              choiceGroup<Mode>({
                legend: t("rideForm.mode"),
                name: "mode",
                options: modes.map((value) => ({ value, label: t(`rideForm.modes.${value}`) })),
                value: mode,
                onChange: (value) => {
                  mode = value;
                  if (modeAsked === "both") lineChanged();
                },
                legendShown: true,
              }),
              hint(asked === "both" ? t("routeForm.modeHintBoth") : t("routeForm.modeHint")),
            ),
          ]
        : [],
    );
  };

  // The colour of the line: one that is picked holds for every ride of it.
  // Only a colour the visitor picked is written: one the screen showed, as
  // the line had it, may have changed on another device since.
  const colourOf = (line: Line | null | undefined) => (line ? (book().colours.get(line.id) ?? null) : null);
  let colour: string | null = colourOf(editing?.line);
  let colourPicked = false;
  // The version of the colour row of each line on show, as the screen first
  // saw it: a colour the visitor picks is written on it, also on a next try
  // after a read, so that what another device chose meanwhile stays a
  // conflict (sixth review of Codex on turfer#58). Each line keeps its own,
  // and moves on only with a write for that line that came through (eighth
  // review).
  const colourSeen = new Map<string, number>();
  const seeColour = (line: Line | null | undefined) => {
    if (line && !colourSeen.has(line.id)) colourSeen.set(line.id, client.colour(line.id)?.version ?? 0);
  };
  seeColour(editing?.line);
  // The badge of the line of a route that is edited. It shows the colour on
  // show, also one just picked and not kept yet, so the pick shows at once;
  // only keeping the route writes it.
  const routeBadge = editing
    ? lineBadge({ line: editing.line.public_number, name: t("routes.line", { line: editing.line.public_number }), colour: colour ?? undefined })
    : null;
  const colours = choiceGroup<string>({
    legend: t("routeForm.colour"),
    name: "line_colour",
    options: linePalette.map((entry) => ({ value: entry.color, label: t(`lineColour.${entry.name}`), colour: entry.color })),
    value: colour,
    onChange: (value) => {
      colour = value;
      colourPicked = true;
      if (routeBadge) setLineColour(routeBadge, colour);
    },
    look: "swatches",
    legendShown: true,
  });

  function lineChanged() {
    if (!lineField) return;
    askMode(modeNeed(lineTyped()));
    const known = lineNamed(lineTyped());
    colour = colourOf(known);
    seeColour(known);
    colourPicked = false;
    setChoice(colours, colour);
    lineField.setError(null);
  }

  // The stops of the route, in order. A key holds no space, so that two keys
  // joined with one name one pair (second review of Codex on turfer#58).
  const keyOf = (id: string | null, name: string) => id ?? `new:${encodeURIComponent(nameKey(name))}`;
  const nameOf = (id: string) => book().stops.find((stop) => stop.id === id)?.name ?? "?";
  let entries: Entry[] = (editing?.route.stop_ids ?? []).map((id) => ({ key: id, id, name: nameOf(id) }));

  // The fields of each pair of neighbouring stops, made once and kept, so
  // that what is typed stays when a stop moves; and the segment each pair had
  // when it first came together here.
  const pairKey = (a: Entry, b: Entry) => [a.key, b.key].sort().join(" ");
  const fieldsOfPair = new Map<string, SegmentFields>();
  const seenOfPair = new Map<string, Seen>();
  const seenOf = (a: Entry, b: Entry): Seen => {
    const known = a.id !== null && b.id !== null ? client.segment(a.id, b.id) : undefined;
    const live = known !== undefined && !known.deleted;
    return { version: known?.version ?? 0, live, distance_m: live ? known.distance_m : null, duration_s: live ? known.duration_s : null };
  };
  const fieldsOf = (a: Entry, b: Entry): SegmentFields => {
    const key = pairKey(a, b);
    const made = fieldsOfPair.get(key);
    if (made) return made;
    const seen = seenOf(a, b);
    seenOfPair.set(key, seen);
    const fields = segmentFields({
      name: "segment",
      labels: { distance: t("routeForm.distance", { from: a.name, to: b.name }), duration: t("routeForm.duration", { from: a.name, to: b.name }) },
      units: { distance: t("routeForm.km"), duration: t("routeForm.min") },
      distance: seen.distance_m,
      duration: seen.duration_s,
      locale,
      onChange: () => {
        fields.setError(null);
        told();
      },
    });
    fieldsOfPair.set(key, fields);
    return fields;
  };

  // The other lines that run a segment, by their routes.
  const otherLines = (a: Entry, b: Entry): string[] => {
    if (a.id === null || b.id === null) return [];
    const [x, y] = [a.id, b.id];
    const numbers = book()
      .routes.filter((other) => other.id !== editing?.route.id)
      .filter((other) => other.stop_ids.some((stop, at) => (stop === x && other.stop_ids[at + 1] === y) || (stop === y && other.stop_ids[at + 1] === x)))
      .map((other) => book().lines.find((line) => line.id === other.line_id)?.public_number)
      .filter((number): number is string => number !== undefined);
    return [...new Set(numbers)].sort((p, q) => p.localeCompare(q, locale, { numeric: true }));
  };

  // What the route knows and misses, from what the fields hold now.
  const facts = text("");
  const status = hint("", { live: true });
  function told() {
    const pairs = entries.slice(1).map((to, at) => [entries[at]!, to] as const);
    const segments = pairs.map(([a, b]) => {
      const { distance_m, duration_s } = fieldsOf(a, b).values();
      const [stop_a_id, stop_b_id] = stopPair(a.key, b.key);
      return { stop_a_id, stop_b_id, distance_m: distance_m ?? null, duration_s: duration_s ?? null, deleted: false };
    });
    // Without a stop the route says so in the place of its stops.
    setHint(facts, entries.length === 0 ? "" : routeFacts(t, locale, entries.length, stretchAlong(entries.map((entry) => entry.key), segments)));
    for (const [a, b] of pairs) {
      const fields = fieldsOf(a, b);
      const { distance_m, duration_s } = fields.values();
      const [noDistance, noDuration] = [distance_m === null || distance_m === undefined, duration_s === null || duration_s === undefined];
      const missing = noDistance && noDuration ? t("routeForm.toFill") : noDistance ? t("routeForm.distanceToFill") : noDuration ? t("routeForm.durationToFill") : null;
      const lines = otherLines(a, b);
      fields.setNote([missing, lines.length > 0 ? t("routeForm.alsoOn", { lines: lines.join(", ") }) : null].filter(Boolean).join(" · "));
    }
  }

  // The controls of the stop on show, to give the keyboard back after a
  // stop moved or went.
  let controls = new Map<string, { up: HTMLButtonElement; down: HTMLButtonElement; remove: HTMLButtonElement }>();
  const ladder = region();
  function redraw() {
    controls = new Map();
    const at = (key: string) => entries.findIndex((entry) => entry.key === key);
    ladder.show(
      entries.length === 0
        ? [text(t("routeForm.noStops"))]
        : [
            routeStops({
              label: editing ? t("routeForm.stopsOf", { line: editing.line.public_number }) : t("routeForm.stops"),
              stops: entries.map((entry, index) => {
                const up = button({ label: t("routeForm.up"), kind: "text", size: "compact", name: t("routeForm.upName", { stop: entry.name }), disabled: index === 0, onClick: () => move(at(entry.key), -1) });
                const down = button({
                  label: t("routeForm.down"),
                  kind: "text",
                  size: "compact",
                  name: t("routeForm.downName", { stop: entry.name }),
                  disabled: index === entries.length - 1,
                  onClick: () => move(at(entry.key), 1),
                });
                const remove = button({ label: t("routeForm.remove"), kind: "text", size: "compact", name: t("routeForm.removeName", { stop: entry.name }), onClick: () => take(at(entry.key)) });
                controls.set(entry.key, { up, down, remove });
                const next = entries[index + 1];
                return { name: entry.name, actions: [up, down, remove], segment: next ? [fieldsOf(entry, next).root] : [] };
              }),
            }),
          ],
    );
    places.show([placeField()]);
    told();
  }

  // A stop one place up or down. The keyboard stays on the stop that
  // moved, on the other way once there is no further.
  function move(index: number, by: -1 | 1) {
    const entry = entries[index];
    const other = entries[index + by];
    if (!entry || !other) return;
    entries = entries.map((each, at) => (at === index ? other : at === index + by ? entry : each));
    redraw();
    setHint(status, t("routeForm.moved", { stop: entry.name, at: index + by + 1, of: entries.length }));
    const moved = controls.get(entry.key);
    const way = by < 0 ? moved?.up : moved?.down;
    (way?.disabled ? (by < 0 ? moved?.down : moved?.up) : way)?.focus();
  }

  // A stop out of the route. The stop itself stays, as do its segments: they
  // belong to its pairs, which other routes may run.
  function take(index: number) {
    const [before, gone, after] = [entries[index - 1], entries[index], entries[index + 1]];
    if (!gone) return;
    entries = entries.filter((_, at) => at !== index);
    if (place === `after ${gone.key}`) place = before ? `after ${before.key}` : "start";
    redraw();
    const joined = before && after ? fieldsOf(before, after).values() : null;
    setHint(
      status,
      before && after && joined?.distance_m === null && joined.duration_s === null
        ? t("routeForm.joined", { before: before.name, after: after.name })
        : t("routeForm.removed", { stop: gone.name }),
    );
    const next = after ?? before;
    (next ? controls.get(next.key)?.remove : stopField.input)?.focus();
  }

  // Where a new stop goes: at the end, at the front, or after a stop.
  let place: Place = "end";
  const places = region();
  const placeField = () => {
    const options: { value: Place; label: string }[] = [
      { value: "end", label: t("routeForm.atEnd") },
      ...(entries.length > 0 ? [{ value: "start" as const, label: t("routeForm.atStart") }] : []),
      ...entries.slice(0, -1).map((entry) => ({ value: `after ${entry.key}` as const, label: t("routeForm.after", { stop: entry.name }) })),
    ];
    if (!options.some((option) => option.value === place)) place = "end";
    return select<Place>({ label: t("routeForm.place"), name: "place", options, value: place, onChange: (value) => (place = value) }).root;
  };

  // Each stop by its name, with its municipality under it if it has one.
  const stopOptions = () =>
    [...book().stops]
      .sort((a, b) => a.name.localeCompare(b.name, locale) || (a.municipality ?? "").localeCompare(b.municipality ?? "", locale))
      .map((stop) => ({ label: stop.name, value: stop.id, ...(stop.municipality === null ? {} : { detail: stop.municipality }) }));
  const stopField = combobox({
    label: t("routeForm.stop"),
    name: "stop",
    options: stopOptions(),
    heading: t("routeForm.yourStops"),
    labels: listLabels,
    placeholder: t("routeForm.stopPlaceholder"),
    maxLength: 60,
    value: "",
  });

  // The stop that is meant: the one picked from the list, as long as its
  // name stays in the field; else the one the typed name fits, exactly as
  // written first, then without capitals and punctuation. Undefined for a
  // stop that is new, null when more than one fits, or when the stop that
  // was picked is gone.
  const stopNamed = (typed: string, picked: string | null): Stop | null | undefined => {
    const stops = book().stops;
    if (picked !== null) return stops.find((stop) => stop.id === picked) ?? null;
    const exact = stops.filter((stop) => stop.name === nameWithoutControls(typed));
    const alike = exact.length > 0 ? exact : stops.filter((stop) => nameKey(stop.name) === nameKey(typed));
    return alike.length > 1 ? null : alike[0];
  };

  function added() {
    // Without the control characters and marks that turn text, which the
    // server refuses and nobody sees, each run as a space: the name keeps its
    // key. The number of the line loses them too (lineTyped).
    const typed = nameWithoutControls(stopField.input.value);
    const picked = stopField.picked();
    stopField.setError(null);
    if (typed === "") return stopField.setError(t("routeForm.error.stop"));
    if (nameKey(typed) === "") return stopField.setError(t("routeForm.error.stopName"));
    const stop = stopNamed(typed, picked);
    if (stop === null) return stopField.setError(picked === null ? t("routeForm.error.stopUnclear") : t("routeForm.error.stopGone"));
    const entry: Entry = stop ? { key: stop.id, id: stop.id, name: stop.name } : { key: keyOf(null, typed), id: null, name: typed };
    if (entries.some((each) => each.key === entry.key)) return stopField.setError(t("routeForm.error.stopTwice"));
    const at = place === "end" ? entries.length : place === "start" ? 0 : entries.findIndex((each) => `after ${each.key}` === place) + 1;
    const [before, after] = [entries[at - 1], entries[at]];
    entries = [...entries.slice(0, at), entry, ...entries.slice(at)];
    // The next stop goes after the one just added, unless it goes to an end.
    if (place !== "end" && place !== "start") place = `after ${entry.key}`;
    redraw();
    setHint(status, before && after ? t("routeForm.added", { stop: entry.name, before: before.name, after: after.name }) : "");
    stopField.setValue("");
    stopField.input.focus();
  }

  const lineAndStops = form({
    name: t("routeForm.stop"),
    children: [
      lineField
        ? lineField.root
        : formWide(row([routeBadge, text(t("routes.line", { line: editing?.line.public_number ?? "" }))]), hint(t("routeForm.lineKept"))),
      modePlace.root,
      formWide(colours, hint(t("routeForm.colourHint"))),
      formWide(stopField.root),
      formWide(places.root),
    ],
    actions: [button({ label: t("routeForm.add"), kind: "secondary", type: "submit" })],
    onSubmit: added,
  });

  // Keeping it all. A try that fails half way wrote some rows: the next one
  // builds on what the server answered, so the version of the route and the
  // segment of each pair follow every write that came through.
  let routeVersion = editing?.route.version ?? 0;
  // The route as the server has it, as far as this screen knows: as it
  // opened, or as the last write of this screen that came through. A route
  // whose line and stops stay as that is not written again: what the visitor
  // did not change is not written, and its version is not this save's.
  let routeHeld: { line_id: string; stop_ids: string[] } | null = editing ? { line_id: editing.route.line_id, stop_ids: editing.route.stop_ids } : null;
  const sameRoute = (a: { line_id: string; stop_ids: string[] } | null, b: { line_id: string; stop_ids: string[] }) =>
    a !== null && a.line_id === b.line_id && a.stop_ids.join() === b.stop_ids.join();
  // The line and the stops as they were on show at the click of the try
  // that last kept the route. "The route is kept" is said only while the
  // form shows that same route: only the main action is off while a try is
  // on its way, so the visitor may have moved a stop or typed another line
  // since the click, in a later try or in this very one, and that was never
  // sent.
  const shown = (number: string, kind: Mode, stops: readonly Entry[]) => [number, kind, ...stops.map((entry) => entry.key)].join(" ");
  const onShow = () => shown(lineTyped(), mode, entries);
  // A route that is edited is kept as it was opened: while it shows that, a
  // try that fails on the colour alone leaves it as it is.
  let keptAsShown: string | null = editing ? onShow() : null;
  // The log of the writes of this save over its tries (pending-write.ts). A
  // write whose answer never came may have come through. Only the write
  // that was on its way when a try failed without an answer of the API: the
  // next try reads first, and takes the version the server then has only
  // when that row holds what was sent. Otherwise the write never arrived,
  // and what another device wrote meanwhile stays a conflict. A refusal
  // wrote nothing, so a version conflict stays one.
  type Write =
    | { colour: { lineId: string; color: string } }
    | { route: { line_id: string; stop_ids: string[] }; shown: string }
    | { pair: string; stops: readonly [string, string]; distance_m: number | null; duration_s: number | null };
  const tries = pendingWrite<Write>();
  const idOf = new Map<string, string>();
  const idFor = (what: string) => idOf.get(what) ?? idOf.set(what, app.newId()).get(what) ?? "";

  // The words for a route that is not kept, by what became of the try
  // (outcome.ts) and then by the code of the refusal.
  const notSaved = ({ code, outcome }: Failed<Write>): string => {
    switch (outcome) {
      case "unsure":
        return t("routeForm.error.notSaved");
      // The server answered in a shape this page does not know: it runs a
      // newer build (build.ts). A write it answered went through.
      case "updated":
        return t("app.outdated");
      // The form stays, with the route in it. The next screen hears the
      // same from the API when it loads, and shows sign-in.
      case "signedOut":
        return t("routeForm.error.signedOut");
      default:
        break;
    }
    switch (code) {
      case "version_conflict":
      case "not_found":
        return t("routeForm.error.conflict");
      case "reference_not_found":
        return t("routeForm.error.gone");
      case "route_too_long":
        return t("routeForm.error.tooLong");
      case "route_limit_reached":
        return t("routeForm.error.routeLimit");
      case "segment_limit_reached":
        return t("routeForm.error.segmentLimit");
      case "line_limit_reached":
        return t("routeForm.error.lineLimit");
      case "stop_limit_reached":
        return t("routeForm.error.stopLimit");
      default:
        // The server answered, and refused: the connection is not what
        // failed.
        return t("routeForm.error.refused");
    }
  };
  // The route goes first, then its segments: once a segment is on its way,
  // the route is kept, whatever stops the segment.
  const keptWithout = ({ code, outcome }: Failed<Write>): string => {
    switch (outcome) {
      case "unsure":
        return t("routeForm.error.keptUnknown");
      case "signedOut":
        return t("routeForm.error.keptSignedOut");
      default:
        break;
    }
    switch (code) {
      case "version_conflict":
      case "not_found":
        return t("routeForm.error.keptConflict");
      case "segment_limit_reached":
        return t("routeForm.error.keptSegmentLimit");
      default:
        return t("routeForm.error.keptNotAll");
    }
  };
  // Whether the route this screen holds is still the one on the server, as
  // far as the last read tells: one that another device wiped or changed
  // since is not kept as the screen shows it (review of CodeRabbit on
  // turfer#103).
  const routeStillHeld = () => {
    const now = book().routes.find((route) => route.id === (editing?.route.id ?? idOf.get("route")));
    return now !== undefined && routeHeld !== null && sameRoute(now, routeHeld);
  };
  // Whether every segment on show holds what this screen last saw of it on
  // the server: no distance or time typed that is not written yet.
  const segmentsAsKept = () =>
    entries.slice(1).every((to, index) => {
      const from = entries[index]!;
      const typed = fieldsOf(from, to).values();
      const seen = seenOfPair.get(pairKey(from, to));
      return seen !== undefined && typed.distance_m === seen.distance_m && typed.duration_s === seen.duration_s;
    });
  // The words for a try that failed on the colour while the route on show
  // is kept already, by an earlier try or as it was opened: the route is
  // kept, and only the colour is not, or not known.
  const keptColour = ({ code, outcome, unsure }: Failed<Write>, showedOther: boolean, line: string): string => {
    if (showedOther) return t("routeForm.error.keptColourConflict", { line });
    if (unsure) return t(outcome === "signedOut" ? "routeForm.error.keptColourUnknownSignedOut" : "routeForm.error.keptColourUnknown", { line });
    if (outcome === "signedOut") return t("routeForm.error.keptColourSignedOut", { line });
    return t(code === "version_conflict" ? "routeForm.error.keptColourConflictUnread" : "routeForm.error.keptColourNot", { line });
  };
  // A write of an earlier try whose answer never came, looked up in what a
  // next try just read: a row that holds what was sent came through, and the
  // next write builds on the version the server has.
  const lookUp = (sent: Write | null, routeId: string) => {
    if (sent && "colour" in sent) {
      const known = client.colour(sent.colour.lineId);
      if (known && !known.deleted && known.color === sent.colour.color) colourSeen.set(sent.colour.lineId, known.version);
    }
    if (sent && "route" in sent) {
      const known = book().routes.find((route) => route.id === routeId);
      if (known && sameRoute(known, sent.route)) {
        routeVersion = known.version;
        routeHeld = sent.route;
        keptAsShown = sent.shown;
      }
    }
    if (sent && "pair" in sent) {
      const known = client.segment(...sent.stops);
      // A wipe sends nothing to keep; a write sends its two values.
      const wiped = sent.distance_m === null && sent.duration_s === null;
      const arrived = known !== undefined && (wiped ? known.deleted : !known.deleted && known.distance_m === sent.distance_m && known.duration_s === sent.duration_s);
      if (arrived) seenOfPair.set(sent.pair, { version: known.version, live: !wiped, distance_m: sent.distance_m, duration_s: sent.duration_s });
    }
  };

  async function submitted(save: HTMLButtonElement) {
    if (save.disabled) return;
    // The route as the screen holds it at the click.
    const at = {
      number: lineTyped(),
      mode,
      modeAsked: modeAsked !== null,
      need: modeAsked,
      colour: colourPicked ? colour : null,
      entries: [...entries],
      pairs: entries.slice(1).map((to, index) => {
        const from = entries[index]!;
        const fields = fieldsOf(from, to);
        return { from, to, fields, typed: fields.values() };
      }),
    };
    stops.setError(null);
    lineField?.setError(null);
    stopField.setError(null);
    let wrong = false;
    // A name in the field of the next stop is not in the route yet. Kept
    // without it, the route would lose a stop without a word.
    if (nameWithoutControls(stopField.input.value) !== "") {
      stopField.setError(t("routeForm.error.stopNotAdded"));
      wrong = true;
    }
    if (lineField && at.number === "") {
      lineField.setError(t("routeForm.error.line"));
      wrong = true;
    } else if (lineField && lineNamed(at.number, at.mode, at.modeAsked) === null) {
      lineField.setError(t("routeForm.error.lineUnclear", { line: at.number }));
      wrong = true;
    }
    for (const { fields, typed } of at.pairs) {
      fields.setError(null);
      if (typed.distance_m === undefined) fields.setError(t("routeForm.error.distance"), "distance");
      else if (typed.duration_s === undefined) fields.setError(t("routeForm.error.duration"), "duration");
      else continue;
      wrong = true;
    }
    if (wrong) return stops.setError(t("routeForm.error.check"));
    if (at.entries.length === 0) return stops.setError(t("routeForm.error.noStops"));

    setBusy(save, true);
    try {
      // A try that failed may have made a line or a stop: read first, so the
      // next one finds them instead of making them again.
      const routeId = editing?.route.id ?? idFor("route");
      if (tries.failedBefore()) {
        // Whether a write without an answer came through, only what the
        // server has can tell: without a read this try sends nothing, and the
        // next one looks again (fourth review of Codex on turfer#58). The try
        // then fails with the reason of the read: a session that is gone
        // means sign in again, never "check your connection". Without such a
        // write a try may go on after a read that failed: sent again, the
        // same write gives the same answer.
        const before = await tries.readFirst(() => client.load());
        if (!still()) return;
        stopField.setOptions(stopOptions());
        if (before.read) {
          forgetWiped(client, idOf);
          lookUp(before.unknown, routeId);
        }
        // A route whose stops stay as they were is not written again below,
        // so the server never gets to say that another device changed or
        // wiped it. What this try just read says it instead: where the route
        // the server has is no longer the one this screen holds, the try
        // stops here as a write on an old version would, and sends nothing.
        // Otherwise the screen went on to say that the route is kept, of a
        // route that was wiped or has other stops by now. A read that failed
        // left the book as it was, and the route in it as this screen holds
        // it.
        if (routeHeld !== null) {
          const now = book().routes.find((route) => route.id === routeId);
          if (!now || !sameRoute(now, routeHeld)) throw new ApiFailure("version_conflict");
        }
      }
      // A number that one kind of line carried needs no question; once both a
      // bus and a tram carry it, the visitor says which (eighth review of
      // Codex on turfer#58).
      if (lineField && at.need === null && modeNeed(at.number) === "both") {
        setBusy(save, false);
        askMode("both");
        lineField.setError(t("routeForm.error.modeNow", { line: at.number }));
        return stops.setError(t("routeForm.error.check"));
      }
      // Looked up again after reading: another device may have made a second
      // line of the number and kind meanwhile. Nothing tells them apart, but
      // the line an earlier try of this screen made is found by its id, as
      // the stops are (below), and as the form for a ride does.
      const own = book().lines.find((known) => known.id === idOf.get(`line ${lineKey(at.number)} ${at.mode}`));
      const named = editing?.line ?? own ?? lineNamed(at.number, at.mode, at.modeAsked);
      if (named === null) {
        setBusy(save, false);
        lineField?.setError(t("routeForm.error.lineUnclear", { line: at.number }));
        return stops.setError(t("routeForm.error.check"));
      }
      // So are the new stops, before anything is written: a stop the first
      // try made is found by its name, and a name that fits more than one
      // stop now is for the visitor to pick from the list.
      const ids = new Map<string, string>();
      const toMake: Entry[] = [];
      for (const entry of at.entries) {
        let id = entry.id ?? book().stops.find((stop) => stop.id === idOf.get(`stop ${nameKey(entry.name)}`))?.id;
        if (id === undefined) {
          const found = stopNamed(entry.name, null);
          if (found === null) {
            setBusy(save, false);
            return stops.setError(t("routeForm.error.stopUnclearNow", { stop: entry.name }));
          }
          id = found?.id;
        }
        if (id === undefined) toMake.push(entry);
        else ids.set(entry.key, id);
      }
      const line =
        named ?? (await client.putLine(idFor(`line ${lineKey(at.number)} ${at.mode}`), { public_number: at.number, mode: at.mode, base_version: 0 }));
      for (const entry of toMake) {
        ids.set(entry.key, (await client.putStop(idFor(`stop ${nameKey(entry.name)}`), { name: entry.name, municipality: null, base_version: 0 })).id);
      }
      const painting = at.colour;
      if (painting !== null && painting !== book().colours.get(line.id)) {
        // The version of the colour row this screen saw. A line it never
        // showed, as one that is new at the click and found after a read,
        // has a row it never saw: version 0, so that a colour another device
        // gave the line meanwhile is a conflict, never overwritten.
        const base = colourSeen.get(line.id) ?? 0;
        const painted = await tries.send({ colour: { lineId: line.id, color: painting } }, () => client.paintLine(line.id, painting, base));
        colourSeen.set(line.id, painted.version);
      }
      const stopIds = at.entries.map((entry) => ids.get(entry.key)!);
      const asked = { line_id: line.id, stop_ids: stopIds };
      if (!sameRoute(routeHeld, asked)) {
        const base = routeVersion;
        const write: Write = { route: asked, shown: shown(at.number, at.mode, at.entries) };
        routeVersion = (await tries.send(write, () => client.putRoute(routeId, { ...asked, base_version: base }))).version;
        routeHeld = asked;
      }
      keptAsShown = shown(at.number, at.mode, at.entries);
      // Only what the visitor changed, on the version this screen saw or
      // last wrote.
      for (const { from, to, typed } of at.pairs) {
        const pair = pairKey(from, to);
        const seen = seenOfPair.get(pair)!;
        if (typed.distance_m === seen.distance_m && typed.duration_s === seen.duration_s) continue;
        const [a, b] = [ids.get(from.key)!, ids.get(to.key)!];
        const distance_m = typed.distance_m ?? null;
        const duration_s = typed.duration_s ?? null;
        const write: Write = { pair, stops: [a, b], distance_m, duration_s };
        if (distance_m === null && duration_s === null) {
          // A segment that knows nothing is no segment.
          if (seen.live) {
            const [stop_a_id, stop_b_id] = stopPair(a, b);
            const gone = await tries.send(write, () =>
              client.wipeSegment({ stop_a_id, stop_b_id, distance_m: seen.distance_m, duration_s: seen.duration_s, version: seen.version, deleted: false } satisfies Segment),
            );
            seenOfPair.set(pair, { version: gone.version, live: false, distance_m: null, duration_s: null });
          }
          continue;
        }
        const kept = await tries.send(write, () => client.putSegment(a, b, { distance_m, duration_s, base_version: seen.version }));
        seenOfPair.set(
          pair,
          kept.deleted
            ? { version: kept.version, live: false, distance_m: null, duration_s: null }
            : { version: kept.version, live: true, distance_m: kept.distance_m, duration_s: kept.duration_s },
        );
      }
      // Someone who left the screen meanwhile stays where they are.
      if (!still()) return;
      app.go(routesAddress);
      showToast({ kind: "success", text: t("routes.saved"), close: t("message.close") });
    } catch (error) {
      // What the try failed on: the write that was on its way, or, when the
      // read before this try failed, the one of an earlier try that is still
      // not known. Whether it came through is not known when it got no
      // answer, or when nothing could look it up since (pending-write.ts).
      const failed = tries.failed(error);
      const { code, outcome, about, unsure } = failed;
      const signedOut = outcome === "signedOut";
      // A colour another device chose meanwhile stays. The screen reads it
      // and shows it, as the form for a ride does, so that the next try
      // keeps the route and writes no colour, unless the visitor picks one
      // again, now knowing the other (Beslissingen 2026-12-27, choice 9).
      let showedOther = false;
      if (code === "version_conflict" && about && "colour" in about) {
        const { lineId } = about.colour;
        const loaded = await client.load().then(
          () => true,
          () => false,
        );
        // The fields stayed open while it read: a line, bus or tram, or a
        // colour chosen meanwhile is newer than what was read, and stays.
        const asAtTheClick = lineTyped() === at.number && mode === at.mode && colour === at.colour;
        if (loaded && still() && asAtTheClick) {
          colourSeen.set(lineId, client.colour(lineId)?.version ?? 0);
          colour = book().colours.get(lineId) ?? null;
          colourPicked = false;
          setChoice(colours, colour);
          if (routeBadge) setLineColour(routeBadge, colour);
          showedOther = true;
        }
      }
      setBusy(save, false);
      if (!still()) return;
      // Beside the sentence above the main action, a message that stays
      // offers to sign in again; the screen stays until it is clicked, so
      // that what is typed can still be copied first (choice 8).
      if (signedOut) {
        sayWrite({
          outcome,
          text: t("signIn.formStays"),
          close: t("message.close"),
          still,
          signIn: { label: t("signIn.again"), onClick: () => app.session.expired(), asked: true },
        });
      }
      // "Kept" is said of the route on show now, not of the one at the
      // click: the form may have moved on while the segment was on its way.
      const routeKept = about !== null && "pair" in about && keptAsShown === onShow();
      // A try that failed on the colour, while the route on show is kept
      // already: never "the route is not kept". The segments come after the
      // colour, so a distance or time typed since was never sent: then the
      // route on show is not kept as it shows (review of Codex on
      // turfer#103).
      const colourOnly = about !== null && "colour" in about && keptAsShown === onShow() && segmentsAsKept() && routeStillHeld();
      const line = editing?.line.public_number ?? at.number;
      // The server runs a newer build: this page cannot read what it kept,
      // and a new load of the page can (build.ts).
      if (outcome === "updated") stops.setError(t("app.outdated"), outcome);
      else if (colourOnly) stops.setError(keptColour(failed, showedOther, line), outcome);
      else if (showedOther) stops.setError(t("routeForm.error.colourConflict", { line }), outcome);
      // A colour another device chose meanwhile that the screen could not
      // read, or did not show since another was chosen while it read: the
      // conflict is the reason, never the connection.
      else if (code === "version_conflict" && about && "colour" in about) stops.setError(t("routeForm.error.colourConflictUnread", { line }), outcome);
      else if (routeKept) stops.setError(!unsure ? keptWithout(failed) : t(signedOut ? "routeForm.error.keptUnknownSignedOut" : "routeForm.error.keptUnknown"), outcome);
      else if (about && "route" in about && unsure) stops.setError(t(signedOut ? "routeForm.error.unknownSignedOut" : "routeForm.error.unknown"), outcome);
      else stops.setError(notSaved(failed), outcome);
    }
  }

  // The stops and their segments. What keeps the route from being kept is
  // said at its end, right above the main action of the page.
  const stops = form({
    name: t("routeForm.stops"),
    children: [formWide(facts, hint(t("routeForm.explain")), status, ladder.root)],
    actions: [],
    onSubmit: () => undefined,
  });

  if (editing) setChoice(colours, colour);
  redraw();
  return {
    root: columns([card({ title: t("routeForm.lineAndStops"), children: [lineAndStops.root] }), card({ title: t("routeForm.stops"), children: [stops.root] })]),
    save: { label: t("routeForm.save"), onClick: (control) => void submitted(control) },
  };
}

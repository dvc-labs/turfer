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
  Uuid,
  lineKey,
  nameKey,
  nameWithoutControls,
  stopPair,
  stretchAlong,
  withoutControls,
} from "@turfer/core";
import { routesAddress } from "./addresses.ts";
import { ApiFailure, forgetWiped } from "./api.ts";
import type { App, Still } from "./app.ts";
import { byNumber, lineBadgeOf, stopNameOf } from "./book-text.ts";
import { button, setBusy } from "./components/button.ts";
import { card } from "./components/card.ts";
import { form, formWide } from "./components/form.ts";
import { setLineColour } from "./components/line-badge.ts";
import { focusStays, keepingFocus, rowButton } from "./components/list.ts";
import { type Cancel, type PageOptions, renderPage } from "./components/page.ts";
import { routeStops } from "./components/route-stops.ts";
import { wayBack } from "./components/router.ts";
import { type SegmentFields, segmentFields } from "./components/segment-fields.ts";
import { select } from "./components/select.ts";
import { columns, hint, region, row, setHint, text } from "./components/text.ts";

import { sayWrite } from "./components/write-message.ts";
import { idsOnce, notKeptText, saySignedOut } from "./form-save.ts";
import { loadScreen } from "./load-screen.ts";
import { lineColour, lineField, lineNamed, modeNeed, modeQuestion, stopField, stopNamed, stopOptions } from "./network-fields.ts";
import { showNotFound } from "./not-found.ts";
import { type Failed, pendingWrite } from "./pending-write.ts";
import { routeFacts } from "./route-text.ts";

export const showNewRoute = (app: App, still: Still) => open(app, still, false);
export const showRouteEdit = (app: App, still: Still) => open(app, still, true);

async function open(app: App, still: Still, editing: boolean): Promise<void> {
  const { t, client } = app;
  await app.session.open(still, async (frame) => {
    document.title = editing ? t("routeForm.titleEdit") : t("routeForm.titleNew");
    const page = (heading: string, content: Node[], mainAction?: PageOptions["mainAction"]) =>
      renderPage(t, { title: { text: heading, label: t("routeForm.label") }, content, back: routesAddress, ...(mainAction ? { mainAction } : {}), ...frame });
    // The heading while it reads, and when it cannot load: what the screen
    // is, never the title of the tab or the words of the ring.
    const opening = (content: Node[]) => page(editing ? t("routeForm.headingOpen") : t("routeForm.headingNew"), content);
    if (!(await loadScreen(app, still, { read: () => client.load(), page: opening, waiting: "routeForm.loading", unreachable: "routes.unreachable" }))) return;
    if (!editing) {
      const maker = draw(app, still, undefined);
      page(t("routeForm.headingNew"), [maker.root], maker.save);
      return;
    }
    const id = Uuid.safeParse(new URLSearchParams(app.search()).get("id"));
    const route = id.success ? client.book().routes.find((known) => known.id === id.data) : undefined;
    const line = route ? client.book().lines.find((known) => known.id === route.line_id) : undefined;
    if (!route || !line) return showNotFound(t, frame);
    const maker = draw(app, still, { route, line });
    page(t("routeForm.headingEdit", { line: line.public_number }), [maker.root], maker.save);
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
  save: { label: string; onClick: (button: HTMLButtonElement) => void; cancel: Cancel };
}

function draw(app: App, still: Still, editing: { route: Route; line: Line } | undefined): Maker {
  const { t, locale, client } = app;
  const book = () => client.book();

  // The line, as the field names it: a bus and a tram may carry one number
  // (network-fields.ts). An existing route stays on its line: no field.
  const lineInput = editing ? null : lineField(app, { placeholder: t("routeForm.linePlaceholder"), value: "", onChange: () => lineChanged() });
  // The number of the line as typed, without the control characters and
  // marks that turn text, which the server refuses and nobody sees.
  const lineTyped = () => withoutControls(lineInput?.input.value ?? "").trim();
  const modeAsk = modeQuestion(app, { both: "routeForm.modeHintBoth", onChange: () => lineChanged() });
  // The line a new route goes on: undefined for a number that is new, null
  // when two lines of one number and one kind fit, which nothing tells apart.
  const lineMeant = (number: string, mode = modeAsk.mode(), asked = modeAsk.asked() !== null) => lineNamed(book(), number, { mode, asked });

  // The badge of the line of a route that is edited. It shows the colour on
  // show, also one just picked and not kept yet, so the pick shows at once;
  // only keeping the route writes it.
  const routeBadge = editing
    ? lineBadgeOf(t, book(), editing.line.id)
    : null;
  // The colour of the line: one that is picked holds for every ride of it.
  // Only a colour the visitor picked is written: one the screen showed, as
  // the line had it, may have changed on another device since.
  const colours = lineColour(app, {
    line: editing?.line,
    onShow: () => {
      if (routeBadge) setLineColour(routeBadge, colours.shown());
    },
  });

  function lineChanged() {
    if (!lineInput) return;
    modeAsk.ask(modeNeed(book(), lineTyped()));
    colours.show(lineMeant(lineTyped()));
    lineInput.setError(null);
  }

  // The stops of the route, in order. A key holds no space, so that two keys
  // joined with one name one pair (second review of Codex on turfer#58).
  const keyOf = (id: string | null, name: string) => id ?? `new:${encodeURIComponent(nameKey(name))}`;
  const nameOf = (id: string) => stopNameOf(t, book(), id);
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
    return [...new Set(numbers)].sort(byNumber(locale));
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

  // The controls of the stops on show, by the key of their stop and what
  // they do ("Kerk up"), to give the keyboard back after a stop moved or went
  // (keepingFocus, as every list).
  const controls = new Map<string, HTMLButtonElement>();
  const ladder = region();
  function redraw() {
    controls.clear();
    const at = (key: string) => entries.findIndex((entry) => entry.key === key);
    ladder.show(
      entries.length === 0
        ? [text(t("routeForm.noStops"), { soft: true })]
        : [
            routeStops({
              label: editing ? t("network.stopsOf", { line: editing.line.public_number }) : t("routeForm.stops"),
              stops: entries.map((entry, index) => {
                const up = rowButton({ label: t("routeForm.up"), name: t("routeForm.upName", { stop: entry.name }), disabled: index === 0, onClick: () => move(at(entry.key), -1) });
                const down = rowButton({
                  label: t("routeForm.down"),
                  name: t("routeForm.downName", { stop: entry.name }),
                  disabled: index === entries.length - 1,
                  onClick: () => move(at(entry.key), 1),
                });
                const remove = rowButton({ label: t("routeForm.remove"), name: t("routeForm.removeName", { stop: entry.name }), onClick: () => take(at(entry.key)) });
                controls.set(`${entry.key} up`, up).set(`${entry.key} down`, down).set(`${entry.key} remove`, remove);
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
    const [up, down] = [controls.get(`${entry.key} up`), controls.get(`${entry.key} down`)];
    focusStays(by < 0 ? up : down, by < 0 ? down : up);
  }

  // A stop out of the route. The stop itself stays, as do its segments: they
  // belong to its pairs, which other routes may run. The keyboard goes as
  // after Wis on every list: to Haal weg of the stop that took the place,
  // else of the stop before, else to the heading of the stops.
  function take(index: number) {
    const [before, gone, after] = [entries[index - 1], entries[index], entries[index + 1]];
    if (!gone) return;
    entries = entries.filter((_, at) => at !== index);
    if (place === `after ${gone.key}`) place = before ? `after ${before.key}` : "start";
    keepingFocus(() => controls, () => redraw(), { held: `${gone.key} remove`, within: root });
    const joined = before && after ? fieldsOf(before, after).values() : null;
    setHint(
      status,
      before && after && joined?.distance_m === null && joined.duration_s === null
        ? t("routeForm.joined", { before: before.name, after: after.name })
        : t("routeForm.removed", { stop: gone.name }),
    );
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

  const nextStop = stopField(app, { label: t("routeForm.stop"), name: "stop", value: "", placeholder: t("routeForm.stopPlaceholder") });

  function added() {
    // Without the control characters and marks that turn text, which the
    // server refuses and nobody sees, each run as a space: the name keeps its
    // key. The number of the line loses them too (lineTyped).
    const typed = nameWithoutControls(nextStop.input.value);
    const picked = nextStop.picked();
    nextStop.setError(null);
    if (typed === "") return nextStop.setError(t("routeForm.error.stop"));
    if (nameKey(typed) === "") return nextStop.setError(t("network.error.stopName"));
    const stop = stopNamed(book(), typed, picked);
    if (stop === null) return nextStop.setError(picked === null ? t("network.error.stopUnclear") : t("network.error.stopGone"));
    const entry: Entry = stop ? { key: stop.id, id: stop.id, name: stop.name } : { key: keyOf(null, typed), id: null, name: typed };
    if (entries.some((each) => each.key === entry.key)) return nextStop.setError(t("routeForm.error.stopTwice"));
    const at = place === "end" ? entries.length : place === "start" ? 0 : entries.findIndex((each) => `after ${each.key}` === place) + 1;
    const [before, after] = [entries[at - 1], entries[at]];
    entries = [...entries.slice(0, at), entry, ...entries.slice(at)];
    // The next stop goes after the one just added, unless it goes to an end.
    if (place !== "end" && place !== "start") place = `after ${entry.key}`;
    redraw();
    setHint(status, before && after ? t("routeForm.added", { stop: entry.name, before: before.name, after: after.name }) : "");
    nextStop.setValue("");
    nextStop.input.focus();
  }

  const lineAndStops = form({
    name: t("routeForm.stop"),
    children: [
      lineInput
        ? lineInput.root
        : formWide(row([routeBadge, text(t("network.lineName", { line: editing?.line.public_number ?? "" }))]), hint(t("routeForm.lineKept"))),
      modeAsk.root,
      formWide(colours.root, hint(t("network.colourHint"))),
      formWide(nextStop.root),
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
  const onShow = () => shown(lineTyped(), modeAsk.mode(), entries);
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
  const { made: idOf, idFor } = idsOnce(app.newId);

  // The words for a route that is not kept, by what became of the try
  // (outcome.ts) and then by the code of the refusal.
  const notKept = {
    unsure: "routeForm.error.notSaved",
    signedOut: "routeForm.error.signedOut",
    refused: "routeForm.error.refused",
    codes: {
      version_conflict: "routeForm.error.conflict",
      not_found: "routeForm.error.conflict",
      reference_not_found: "routeForm.error.gone",
      route_too_long: "routeForm.error.tooLong",
      route_limit_reached: "routeForm.error.routeLimit",
      segment_limit_reached: "routeForm.error.segmentLimit",
      line_limit_reached: "routeForm.error.lineLimit",
      stop_limit_reached: "routeForm.error.stopLimit",
    },
  } as const;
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
    colours.lookUp(sent);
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
      mode: modeAsk.mode(),
      modeAsked: modeAsk.asked() !== null,
      need: modeAsk.asked(),
      colour: colours.toWrite(),
      entries: [...entries],
      pairs: entries.slice(1).map((to, index) => {
        const from = entries[index]!;
        const fields = fieldsOf(from, to);
        return { from, to, fields, typed: fields.values() };
      }),
    };
    stops.setError(null);
    lineInput?.setError(null);
    nextStop.setError(null);
    let wrong = false;
    // A name in the field of the next stop is not in the route yet. Kept
    // without it, the route would lose a stop without a word.
    if (nameWithoutControls(nextStop.input.value) !== "") {
      nextStop.setError(t("routeForm.error.stopNotAdded"));
      wrong = true;
    }
    if (lineInput && at.number === "") {
      lineInput.setError(t("routeForm.error.line"));
      wrong = true;
    } else if (lineInput && at.need === null && modeNeed(book(), at.number) === "both") {
      // A read since the line was typed, such as the one after a conflict
      // on the colour, can bring a line of the other kind: bus or tram is
      // asked then, never refused as two lines of one kind (review of
      // CodeRabbit on turfer#105). The same question after the read of a
      // next try is asked below.
      modeAsk.ask("both");
      lineInput.setError(t("routeForm.error.modeNow", { line: at.number }));
      wrong = true;
    } else if (lineInput && lineMeant(at.number, at.mode, at.modeAsked) === null) {
      lineInput.setError(t("routeForm.error.lineUnclear", { line: at.number }));
      wrong = true;
    }
    for (const { fields, typed } of at.pairs) {
      fields.setError(null);
      if (typed.distance_m === undefined) fields.setError(t("routeForm.error.distance"), "distance");
      else if (typed.duration_s === undefined) fields.setError(t("routeForm.error.duration"), "duration");
      else continue;
      wrong = true;
    }
    if (wrong) return stops.showWrong(t("form.check"), lineAndStops.root);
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
        nextStop.setOptions(stopOptions(book(), locale));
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
      if (lineInput && at.need === null && modeNeed(book(), at.number) === "both") {
        setBusy(save, false);
        modeAsk.ask("both");
        lineInput.setError(t("routeForm.error.modeNow", { line: at.number }));
        return stops.showWrong(t("form.check"), lineAndStops.root);
      }
      // Looked up again after reading: another device may have made a second
      // line of the number and kind meanwhile. Nothing tells them apart, but
      // the line an earlier try of this screen made is found by its id, as
      // the stops are (below), and as the form for a ride does.
      const own = book().lines.find((known) => known.id === idOf.get(`line ${lineKey(at.number)} ${at.mode}`));
      const named = editing?.line ?? own ?? lineMeant(at.number, at.mode, at.modeAsked);
      if (named === null) {
        setBusy(save, false);
        lineInput?.setError(t("routeForm.error.lineUnclear", { line: at.number }));
        return stops.showWrong(t("form.check"), lineAndStops.root);
      }
      // So are the new stops, before anything is written: a stop the first
      // try made is found by its name, and a name that fits more than one
      // stop now is for the visitor to pick from the list.
      const ids = new Map<string, string>();
      const toMake: Entry[] = [];
      for (const entry of at.entries) {
        let id = entry.id ?? book().stops.find((stop) => stop.id === idOf.get(`stop ${nameKey(entry.name)}`))?.id;
        if (id === undefined) {
          const found = stopNamed(book(), entry.name, null);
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
      await colours.paint(line, at.colour, (write, request) => tries.send(write, request));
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
      // Said on the list of routes, where the maker goes. Someone who left
      // the screen meanwhile stays where they are.
      sayWrite({ outcome: "kept", text: t("routes.saved"), close: t("message.close"), still, goes: () => app.go(routesAddress) });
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
        // The fields stayed open while it read: a line, bus or tram, or a
        // colour chosen meanwhile is newer than what was read, and stays.
        const asAtTheClick = () => lineTyped() === at.number && modeAsk.mode() === at.mode && colours.shown() === at.colour;
        showedOther = await colours.readAfterConflict(about.colour.lineId, asAtTheClick, still);
      }
      setBusy(save, false);
      if (!still()) return;
      // Beside the sentence above the main action, a message that stays
      // offers to sign in again (form-save.ts).
      if (signedOut) saySignedOut(app, still);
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
      else stops.setError(notKeptText(t, failed, notKept), outcome);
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

  const root = columns([card({ title: t("routeForm.lineAndStops"), children: [lineAndStops.root] }), card({ title: t("routeForm.stops"), children: [stops.root] })]);
  redraw();
  return {
    root,
    // Annuleren beside it, back to where the maker came from, as in the
    // ride form (Beslissingen 2026-12-30, choice 1).
    save: { label: t("routeForm.save"), onClick: (control) => void submitted(control), cancel: { label: t("form.cancel"), href: wayBack(routesAddress), back: routesAddress } },
  };
}

// The form of a ride, at /app/rides/new and /app/rides/edit: one goal, real
// labels, and the codes of the API turned into words. The page checks and
// sends it; the browser never does. A line or a stop that is typed and does
// not exist yet is made first. A distance or an arrival is only ever filled
// in from what the Turfer typed before: the segments of a route, or an
// earlier ride between the same stops.
import {
  type Line,
  type Mode,
  type Ride,
  RideWrite,
  type Stop,
  type Trip,
  Uuid,
  arrivesBeforeDeparture,
  earlierDistance,
  firstRideDay,
  lineKey,
  linePalette,
  lineStops,
  linesAtStops,
  modes,
  nameKey,
  nameWithoutControls,
  routeFor,
  routeInDoubt,
  routeStretch,
  ruleOf,
  segmentsOnRoute,
  stopsAhead,
  stretchAlong,
  travelMinutes,
  withoutControls,
} from "@turfer/core";
import { formatDistance } from "@turfer/i18n";
import { ApiFailure, type FailureCode, type Shared, failureOf, forgetWiped, passName } from "./api.ts";
import type { App, Still } from "./app.ts";
import { button, buttonLink, setBusy } from "./components/button.ts";
import { celebrate } from "./components/confetti.ts";
import { choiceGroup, setChoice, setChoiceColour, showChoices } from "./components/choice-group.ts";
import { type ComboboxGroup, combobox } from "./components/combobox.ts";
import { dateField } from "./components/date-field.ts";
import { delayField, parseDelay } from "./components/delay-field.ts";
import { disclosure } from "./components/disclosure.ts";
import { type Field, field, parseClockTime } from "./components/field.ts";
import { form, formWide } from "./components/form.ts";
import { loadingState } from "./components/loading-state.ts";
import { renderPage } from "./components/page.ts";
import { select } from "./components/select.ts";
import { card } from "./components/card.ts";
import { routeStops } from "./components/route-stops.ts";
import { wayBack } from "./components/router.ts";
import { columns, hint, region, setHint, text } from "./components/text.ts";
import { timeField } from "./components/time-field.ts";
import { showToast } from "./components/toast.ts";
import { toggle } from "./components/toggle.ts";
import { sayWrite } from "./components/write-message.ts";
import { showNotFound } from "./not-found.ts";
import { outcomeOf } from "./outcome.ts";
import { type BeforeTry, type Failed, pendingWrite } from "./pending-write.ts";
import { cheerText, milestoneOf } from "./payback-text.ts";
import { clockAfter, explainRule, minutesText, rideRuleOf } from "./ride-text.ts";
import { ridesAddress } from "./rides.ts";
import { durationText, routeFacts, routeOrder } from "./route-text.ts";

// What the form starts from: a ride to change, a ride to go back from, or
// the stop of a new ride, picked on the screen of that stop.
interface Start {
  ride?: Ride | undefined;
  returnOf?: Ride | undefined;
  boardsAt?: Stop | undefined;
}

export const showNewRide = (app: App, still: Still) => open(app, still, false);
export const showRideEdit = (app: App, still: Still) => open(app, still, true);

async function open(app: App, still: Still, editing: boolean): Promise<void> {
  const { t, client } = app;
  await app.session.open(still, async (frame) => {
    const heading = editing ? t("rideForm.headingEdit") : t("rideForm.headingNew");
    document.title = editing ? t("rideForm.titleEdit") : t("rideForm.titleNew");
    const page = (content: Node) => renderPage(t, { title: { text: heading, label: t("rides.heading") }, content: [content], back: ridesAddress, ...frame });
    page(loadingState(t("rides.loading")));
    try {
      await client.load();
    } catch (error) {
      if (!still()) return;
      // Nobody is signed in any more: sign-in, not a screen that cannot load.
      if (failureOf(error) === "unauthenticated") app.session.expired();
      // Not something that just happened but what this screen is.
      else page(text(t(outcomeOf(failureOf(error)) === "updated" ? "app.outdated" : "rides.unreachable")));
      return;
    }
    if (!still()) return;
    const query = new URLSearchParams(app.search());
    const rideAt = (name: string) => {
      const id = Uuid.safeParse(query.get(name));
      const ride = id.success ? client.ride(id.data) : undefined;
      return ride && !ride.deleted ? ride : undefined;
    };
    if (!editing) {
      // "Nieuwe rit vanaf hier" on the screen of a stop: that stop, by its
      // id, as long as it is there.
      const stopId = Uuid.safeParse(query.get("from"));
      const boardsAt = stopId.success ? client.book().stops.find((stop) => stop.id === stopId.data) : undefined;
      page(draw(app, still, heading, { returnOf: rideAt("return"), boardsAt }));
      return;
    }
    const ride = rideAt("id");
    if (ride) page(draw(app, still, heading, { ride }));
    else showNotFound(t);
  });
}

// Kilometres as someone types them, with a comma or a point, in metres.
function parseDistance(typed: string): number | null | undefined {
  const value = typed.trim();
  if (value === "") return null;
  if (!/^\d{1,4}([.,]\d{1,3})?$/.test(value)) return undefined;
  const metres = Math.round(Number(value.replace(",", ".")) * 1000);
  return metres >= 1 && metres <= 1_000_000 ? metres : undefined;
}

function draw(app: App, still: Still, heading: string, start: Start): HTMLElement {
  const { t, locale, client } = app;
  // The day the form opens on. Whether a ride lies in the future is asked at
  // the click: a form may stay open past midnight.
  const today = app.today();
  const editing = start.ride;
  const from = start.returnOf;
  const book = () => client.book();
  // The rewards and tariffs, for the cheer when a ride brings its pass to a
  // milestone. Read beside the form and never waited for: without them a
  // kept ride is only kept.
  let shared: Shared | null = null;
  client.shared().then(
    (loaded) => (shared = loaded),
    () => undefined,
  );
  const optional = t("rideForm.optional");
  const listLabels = { toggle: t("list.show") };
  const kilometres = new Intl.NumberFormat(locale, { maximumFractionDigits: 3, useGrouping: false });

  // Bus or tram, as chosen in the form. It starts as the line the form opens
  // with.
  let mode: Mode = book().lines.find((known) => known.id === (editing?.line_id ?? from?.line_id))?.mode ?? "bus";

  // Lines and stops, as the fields name them.
  // Two lines may carry one number, a bus and a tram: bus or tram, asked in
  // the form, then tells them apart.
  const linesNumbered = (number: string) => book().lines.filter((line) => lineKey(line.public_number) === lineKey(number));
  // Two lines of one number and one kind have nothing to tell them apart
  // by: the line the form opened with then stays the line, so a ride never
  // moves to another line while its line is not changed.
  const opensWith = editing?.line_id ?? from?.line_id;
  // The line a number means. Where the form asks bus or tram, the answer
  // decides; where it does not, a number that one kind of line carries is
  // that line, and bus or tram, which nobody answered, decides nothing.
  // Undefined for a line that is new, null when more than one line fits and
  // nothing tells which: one is never picked for the visitor.
  const lineNamed = (number: string): Line | null | undefined => {
    const same = linesNumbered(number);
    const fits = modeAsked === null ? same : same.filter((line) => line.mode === mode);
    if (fits.length > 1) return fits.find((line) => line.id === opensWith) ?? null;
    return fits[0];
  };
  // The stop that is meant: the one picked from the list, as long as its
  // name stays in the field; else the one the typed name fits. Undefined for
  // a stop that is new, null when more than one stop fits and nothing tells
  // which, and also when the stop that was picked is gone: a pick is that
  // stop, never another one of its name. As at De Lijn, what stands between brackets is part of the name,
  // so only the name counts. A stop written exactly as typed comes first;
  // then one that is the same without capitals and punctuation. Where
  // several fit, the stop the form opened with stays the stop, so a ride
  // never moves to another stop while its stop is not changed; else the
  // visitor picks it from the list.
  const stopNamed = (typed: string, picked: string | null, opened?: string): Stop | null | undefined => {
    const stops = book().stops;
    if (picked !== null) return stops.find((stop) => stop.id === picked) ?? null;
    const key = nameKey(typed);
    if (key === "") return undefined;
    const exact = stops.filter((stop) => stop.name === nameWithoutControls(typed));
    const alike = exact.length > 0 ? exact : stops.filter((stop) => nameKey(stop.name) === key);
    if (alike.length > 1) return alike.find((stop) => stop.id === opened) ?? null;
    return alike[0];
  };
  const opened = { from: editing?.from_stop_id ?? from?.to_stop_id ?? start.boardsAt?.id, to: editing?.to_stop_id ?? from?.from_stop_id };
  const lineOf = (id: string | undefined) => book().lines.find((line) => line.id === id);
  // The line the form shows for the number in its field: looked up when the
  // form opens and when the visitor changes the line or answers bus or tram,
  // and then kept by its id. What another device writes while a try is on
  // its way changes the book, never the line that was meant.
  let meant: Line | null | undefined = lineOf(opensWith);
  const stopOf = (id: string | undefined) => book().stops.find((candidate) => candidate.id === id)?.name ?? "";
  // Each number once, for the list and the quick choice.
  const knownLines = [...book().lines]
    .filter((known, at, all) => all.findIndex((other) => lineKey(other.public_number) === lineKey(known.public_number)) === at)
    .sort((a, b) => a.public_number.localeCompare(b.public_number, locale, { numeric: true }));

  // The ride the form opens with.
  const first = {
    line: lineOf(editing?.line_id ?? from?.line_id),
    from: stopOf(editing?.from_stop_id ?? from?.to_stop_id ?? start.boardsAt?.id),
    to: stopOf(editing?.to_stop_id ?? from?.from_stop_id),
    // A ride that is changed keeps its product, also one that was wiped
    // since. A return is a new ride: it starts on the pass of the way there
    // only while that pass is there.
    product: editing?.wallet_item_id ?? (book().wallet.some((item) => item.id === from?.wallet_item_id) ? (from?.wallet_item_id ?? "") : ""),
  };

  const date = dateField({
    label: t("rideForm.date"),
    name: "service_date",
    value: editing?.service_date ?? today,
    // Asked each time the calendar opens: the day may have turned.
    today: () => app.today(),
    min: firstRideDay,
    max: () => app.today(),
    locale,
    labels: { open: t("date.open"), previousMonth: t("date.previousMonth"), nextMonth: t("date.nextMonth") },
    placeholder: t("date.placeholder"),
    // Which rides came before this one depends on its day.
    onChange: () => fillDistance(),
  });

  const line = combobox({
    label: t("rideForm.line"),
    name: "line",
    options: knownLines.map((known) => known.public_number),
    heading: t("rideForm.yourLines"),
    labels: listLabels,
    placeholder: t("rideForm.linePlaceholder"),
    maxLength: 12,
    value: first.line?.public_number ?? "",
    onChange: () => lineChanged(),
  });
  // The number of the line as typed, without the control characters and
  // marks that turn text, which the server refuses and nobody sees: some apps
  // put them around a copied name. A stop's name loses them the same way,
  // each run as a space (nameWithoutControls), and so do the note and the
  // number of the vehicle: what is sent is what the field shows.
  const lineTyped = () => withoutControls(line.input.value).trim();
  const quick =
    knownLines.length === 0
      ? null
      : choiceGroup({
          legend: t("rideForm.quick"),
          name: "quick_line",
          options: knownLines.map((known) => ({
            value: known.public_number,
            label: t("rides.line", { line: known.public_number }),
            colour: book().colours.get(known.id),
          })),
          value: first.line?.public_number ?? null,
          onChange: (number) => {
            line.setValue(number);
            lineChanged();
          },
          look: "lines",
          legendShown: true,
        });
  const quickHint = hint(t("rideForm.quickHint"));

  // Bus or tram: asked for a line that is new, and for a number that both
  // a bus and a tram of the account carry.
  type ModeNeed = "new" | "both" | null;
  const modeNeed = (number: string): ModeNeed => {
    const same = linesNumbered(number);
    if (number.trim() === "") return null;
    if (same.length === 0) return "new";
    return new Set(same.map((known) => known.mode)).size > 1 ? "both" : null;
  };
  let modeAsked: ModeNeed = null;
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
                  // Another line of the same number: its colour, its route.
                  if (modeAsked === "both") lineChanged();
                },
                legendShown: true,
              }),
              hint(asked === "both" ? t("rideForm.modeHintBoth") : t("rideForm.modeHint")),
            ),
          ]
        : [],
    );
  };

  // The colour of the line. One that is picked holds for every ride of it.
  // Only a colour the visitor picked is written: one the form showed, as the
  // line had it, may have changed on another device since.
  const colourOf = (known: Line | null | undefined) => (known ? (book().colours.get(known.id) ?? null) : null);
  let colour: string | null = colourOf(meant);
  let colourPicked = false;
  // The version of the colour row of each line on show, as the form first
  // saw it: a picked colour is written on it, also on a next try after a
  // read, so that what another device chose meanwhile stays a conflict.
  const colourSeen = new Map<string, number>();
  const seeColour = (known: Line | null | undefined) => {
    if (known && !colourSeen.has(known.id)) colourSeen.set(known.id, client.colour(known.id)?.version ?? 0);
  };
  seeColour(meant);
  const colours = choiceGroup<string>({
    legend: t("rideForm.colour"),
    name: "line_colour",
    options: linePalette.map((entry) => ({ value: entry.color, label: t(`lineColour.${entry.name}`), colour: entry.color })),
    value: colour,
    onChange: (value) => {
      colour = value;
      colourPicked = true;
      showColours();
    },
    look: "swatches",
  });
  // Each badge of the quick choice in the colour of its line, and the badge
  // of the line that is meant in the colour on show, also one just picked
  // and not kept yet, so the pick shows at once. Only keeping the ride
  // writes it.
  const showColours = () => {
    if (!quick) return;
    for (const known of knownLines) {
      const isMeant = meant !== null && meant !== undefined && lineKey(meant.public_number) === lineKey(known.public_number);
      setChoiceColour(quick, known.public_number, isMeant ? colour : (book().colours.get(known.id) ?? null));
    }
  };

  // Each stop by its name, with its municipality under it if it has one.
  const stopOption = (stop: Stop) => ({ label: stop.name, value: stop.id, ...(stop.municipality === null ? {} : { detail: stop.municipality }) });
  const stopOptions = () =>
    [...book().stops].sort((a, b) => a.name.localeCompare(b.name, locale) || (a.municipality ?? "").localeCompare(b.municipality ?? "", locale)).map(stopOption);
  const stopField = (label: string, name: string, value: string, picked: string | undefined) =>
    combobox({
      label,
      name,
      options: stopOptions(),
      heading: t("rideForm.yourStops"),
      labels: listLabels,
      maxLength: 60,
      value,
      ...(picked === undefined ? {} : { picked }),
      onChange: () => tripChanged(),
    });
  const fromStop = stopField(t("rideForm.from"), "from_stop", first.from, opened.from);
  const toStop = stopField(t("rideForm.to"), "to_stop", first.to, opened.to);

  const clockField = (label: string, name: string, value: string | null, changed: () => void): Field =>
    timeField({
      label,
      name,
      placeholder: t("time.placeholder"),
      value: value ?? "",
      labels: { now: t("rideForm.now") },
      now: () => app.now(),
      onChange: changed,
    });
  // An arrival that the form filled in from a route may be replaced by the
  // form; one that was typed is the Turfer's.
  let arrivalFilled = false;
  const departure = clockField(t("rideForm.departure"), "planned_departure", editing?.planned_departure ?? null, () => {
    fillDistance();
    fillArrival();
  });
  // As in the prototype, the arrival follows each key of the departure, not
  // only a departure that was left: what the form proposes it may replace as
  // often as it likes, and what was typed it never touches. The field's own
  // listener, which puts in the colon, comes first.
  departure.input.addEventListener("input", () => {
    fillDistance();
    fillArrival();
  });
  // An arrival that was typed, or filled in with "nu", is the Turfer's: what
  // the form said about its own proposal, or about why it had none, no
  // longer holds.
  const arrival = clockField(t("rideForm.arrival"), "planned_arrival", editing?.planned_arrival ?? null, () => {
    arrivalFilled = false;
    if (arrival.input.value.trim() !== "") setHint(arrivalHint, "");
    showTravelTime();
  });
  arrival.input.addEventListener("input", () => {
    arrivalFilled = false;
    setHint(arrivalHint, "");
  });
  const arrivalHint = hint("", { live: true });

  const lateField = (label: string, name: string, value: number | null): Field =>
    delayField({
      label,
      name,
      optional,
      placeholder: t("rideForm.delayPlaceholder"),
      value,
      labels: { less: t("rideForm.less"), more: t("rideForm.more") },
      onChange: () => showTravelTime(),
    });
  // A new ride, a return too, starts on time at both ends. A ride that is
  // changed shows what it has: an empty delay stays empty, unknown.
  const startDelay = (kept: number | null | undefined) => (editing ? (kept ?? null) : 0);
  const departureDelay = lateField(t("rideForm.departureDelay"), "departure_delay_min", startDelay(editing?.departure_delay_min));
  const arrivalDelay = lateField(t("rideForm.arrivalDelay"), "arrival_delay_min", startDelay(editing?.arrival_delay_min));

  // A distance that the form filled in may be replaced by the form; one that
  // was typed is the Turfer's.
  let distanceFilled = false;
  const distance = field({
    label: t("rideForm.distance"),
    name: "distance_km",
    type: "decimal",
    optional,
    placeholder: t("rideForm.distancePlaceholder"),
    value: editing?.distance_m == null ? "" : kilometres.format(editing.distance_m / 1000),
  });
  distance.input.addEventListener("input", () => {
    distanceFilled = false;
    setHint(distanceHint, "");
  });
  const distanceHint = hint("", { live: true });

  const passes = book().wallet;
  const product = select({
    label: t("rideForm.product"),
    name: "wallet_item_id",
    options: [
      { value: "", label: t("rideForm.singleTicket") },
      ...passes.map((item) => ({ value: item.id, label: item.name })),
      // A ride keeps a product that was wiped since, until another is picked.
      ...(first.product !== "" && !passes.some((item) => item.id === first.product)
        ? [{ value: first.product, label: t("rideForm.productWiped", { name: passName(client.product(first.product)) ?? t("rides.unknown") }) }]
        : []),
    ],
    value: first.product,
  });
  const vehicle = field({ label: t("rideForm.vehicle"), name: "vehicle_number", optional, maxLength: 20, value: editing?.vehicle_number ?? "" });
  const note = field({
    label: t("rideForm.note"),
    name: "note",
    optional,
    maxLength: 30,
    value: editing?.note ?? "",
    ...(editing?.note_unreadable ? { hint: t("rideForm.noteUnreadable") } : {}),
  });
  const detour = toggle({
    label: t("rideForm.detour"),
    name: "detour",
    checked: editing?.detour ?? false,
    hint: t("rideForm.detourHint"),
    onChange: () => tripChanged(),
  });
  const travelTime = hint(t("rideForm.travelTimeEmpty"), { live: true });
  // Why the routes fill in nothing at all: they go different ways between
  // the stops. Said once, and kept whatever the Turfer types in the fields,
  // which leaves it true.
  const doubtHint = hint("", { live: true });

  // A stop by its name, as a hint says it.
  const stopName = (id: string) => book().stops.find((stop) => stop.id === id)?.name ?? "?";
  // Why the route of the ride gives no distance or no time: the segments on
  // the way that miss one, counted, and the first of them by its stops.
  // Empty when none misses it.
  const lacking = (what: "distance" | "duration", pairs: readonly [string, string][]): string => {
    const [first] = pairs;
    if (!first) return "";
    const values = { line: meant?.public_number ?? "", count: pairs.length, from: stopName(first[0]), to: stopName(first[1]) };
    if (what === "distance") return t(pairs.length === 1 ? "rideForm.routeWithoutDistance.one" : "rideForm.routeWithoutDistance.other", values);
    return t(pairs.length === 1 ? "rideForm.routeWithoutDuration.one" : "rideForm.routeWithoutDuration.other", values);
  };

  // The ride as far as its line and both stops exist already.
  const trip = (): Trip | null => {
    const [known, a, b] = [
      meant,
      stopNamed(fromStop.input.value, fromStop.picked(), opened.from),
      stopNamed(toStop.input.value, toStop.picked(), opened.to),
    ];
    return known && a && b && a.id !== b.id ? { line_id: known.id, from_stop_id: a.id, to_stop_id: b.id } : null;
  };

  function fillDistance() {
    if (distance.input.value.trim() !== "" && !distanceFilled) return;
    const clear = (why = "") => {
      if (distanceFilled) distance.setValue("");
      distanceFilled = false;
      setHint(distanceHint, why);
    };
    const asked = trip();
    // A detour is longer than the way itself.
    if (detour.input.checked || !asked) return clear();
    const stretch = routeStretch(book().routes, book().segments, asked);
    // Only from a ride that came before this one: on an earlier day, or
    // earlier on its day.
    const before = { service_date: date.value() ?? today, planned_departure: parseClockTime(departure.input.value) };
    const metres = stretch?.distance_m ?? earlierDistance(book().rides, asked, { exceptId: editing?.id, before });
    // Nothing to fill in from: say which segment of the route misses its
    // distance. Routes in doubt have a hint of their own (sayDoubt).
    if (metres === null) return clear(stretch ? lacking("distance", stretch.withoutDistance) : "");
    distance.setValue(kilometres.format(metres / 1000));
    distanceFilled = true;
    const number = meant?.public_number ?? "";
    setHint(
      distanceHint,
      stretch?.distance_m == null
        ? t("rideForm.distanceEarlier")
        : stretch.parts === 1
          ? t("rideForm.distanceFromRoute.one", { line: number })
          : t("rideForm.distanceFromRoute.other", { line: number, count: stretch.parts }),
    );
  }

  // Planned departure and the durations of the segments give the planned
  // arrival. It can be typed over: that is no delay, which has its own field.
  function fillArrival() {
    const typed = arrival.input.value.trim() !== "" && !arrivalFilled;
    // A detour goes another way than the route, so it takes another time.
    const asked = detour.input.checked ? null : trip();
    const stretch = asked ? routeStretch(book().routes, book().segments, asked) : null;
    const seconds = stretch?.duration_s ?? null;
    const leaves = parseClockTime(departure.input.value);
    if (!typed && seconds !== null && leaves !== null) {
      const minutes = Math.round(seconds / 60);
      arrival.setValue(clockAfter(leaves, minutes));
      arrivalFilled = true;
      setHint(arrivalHint, t("rideForm.arrivalFromRoute", { line: meant?.public_number ?? "", time: minutesText(t, minutes) }));
    } else if (!typed) {
      if (arrivalFilled) arrival.setValue("");
      arrivalFilled = false;
      // Why the route gives no arrival: a segment on the way without its
      // time. Routes in doubt have a hint of their own (sayDoubt).
      setHint(arrivalHint, stretch ? lacking("duration", stretch.withoutDuration) : "");
    }
    showTravelTime();
  }

  // The travel time, or why there is none: no times yet, or delays that put
  // the arrival before the departure.
  function showTravelTime() {
    const timed = {
      service_date: date.value() ?? today,
      planned_departure: parseClockTime(departure.input.value),
      planned_arrival: parseClockTime(arrival.input.value),
      departure_delay_min: parseDelay(departureDelay.input.value) ?? null,
      arrival_delay_min: parseDelay(arrivalDelay.input.value) ?? null,
    };
    const minutes = travelMinutes(timed);
    setHint(
      travelTime,
      minutes !== null
        ? t("rideForm.travelTime", { time: minutesText(t, minutes) })
        : arrivesBeforeDeparture(timed)
          ? t("rideForm.travelTimeBackwards")
          : t("rideForm.travelTimeEmpty"),
    );
  }

  // Whether the routes that count for this ride go different ways between
  // its stops (routeInDoubt), so that the form fills in nothing from them.
  // Not for a detour, which takes no route.
  function sayDoubt() {
    const asked = detour.input.checked ? null : trip();
    setHint(doubtHint, asked && routeInDoubt(book().routes, asked) ? t("rideForm.routesDiffer", { line: meant?.public_number ?? "" }) : "");
  }

  // What the lists of the stops offer first once the line is known: the
  // stops of its routes, in the order of the route that the screen of the
  // routes shows first (lineStops), and at Naar the stops after the boarding
  // stop, per direction (stopsAhead); with a boarding stop that is empty,
  // new or on no route of the line, the stops of the line. Without a line
  // with routes, every stop. Any other stop is found by typing, among the
  // other stops, so a detour or a stop of another's name can still be picked
  // (api/client.md, part 3). The lists choose nothing and fill nothing in:
  // what stands in a field stays, also when it is not on offer (part 4).
  function offerStops() {
    const known = meant ?? undefined;
    const routes = known ? book().routes.filter((route) => route.line_id === known.id).sort(routeOrder(book(), locale)) : [];
    const along = known ? lineStops(routes, known.id) : [];
    if (!known) {
      for (const each of [fromStop, toStop]) each.setShortlist(null);
      return;
    }
    const byId = new Map(book().stops.map((stop) => [stop.id, stop]));
    const optionsOf = (ids: readonly string[]) => ids.flatMap((id) => byId.get(id) ?? []).map(stopOption);
    const others = t("rideForm.otherStops");
    const ofLine = (ids: readonly string[]) => ({ heading: t("rideForm.stopsOfLine", { line: known.public_number }), options: optionsOf(ids) });
    // A list with no stop to offer first offers every stop, as without a line.
    const shortlist = (groups: ComboboxGroup[]) => (groups.some((group) => group.options.length > 0) ? { groups, others } : null);
    fromStop.setShortlist(shortlist([ofLine(along)]));
    const boarding = stopNamed(fromStop.input.value, fromStop.picked(), opened.from);
    const ahead = boarding ? stopsAhead(routes, known.id, boarding.id) : [];
    toStop.setShortlist(
      shortlist(
        ahead.length > 0
          ? ahead.map((direction) => ({ heading: t("rideForm.towards", { stop: stopName(direction.towards) }), options: optionsOf(direction.stop_ids) }))
          : [ofLine(along.filter((id) => id !== boarding?.id))],
      ),
    );
  }

  // What the quick choice offers once Van names a stop the account knows:
  // the lines that stop there, by its routes and by the rides from and to
  // it, the same lines as the screen of that stop shows (linesAtStops).
  // Without such a stop at Van (empty, new, or a name more stops carry and
  // none picked), every line. A stop where no line stops yet says so, and
  // a line can always be typed. The quick choice offers numbers: a number
  // shows where a bus or a tram of it stops, and bus or tram is asked as
  // ever. It chooses nothing, and the line in the field stays on offer,
  // also where it does not stop (api/client.md, parts 3 and 4).
  function offerLines() {
    if (!quick) return;
    const boarding = stopNamed(fromStop.input.value, fromStop.picked(), opened.from);
    if (!boarding) {
      showChoices(quick, null);
      setHint(quickHint, t("rideForm.quickHint"));
      return;
    }
    const here = linesAtStops(book().routes, book().rides).get(boarding.id) ?? new Set<string>();
    const stopping = new Set(book().lines.filter((known) => here.has(known.id)).map((known) => lineKey(known.public_number)));
    const typed = lineKey(lineTyped());
    showChoices(
      quick,
      new Set(knownLines.filter((known) => stopping.has(lineKey(known.public_number)) || lineKey(known.public_number) === typed).map((known) => known.public_number)),
    );
    setHint(quickHint, t(stopping.size === 0 ? "rideForm.noLineAtStop" : "rideForm.quickHint"));
  }

  function tripChanged() {
    offerLines();
    offerStops();
    sayDoubt();
    fillDistance();
    fillArrival();
    showOverview();
  }

  // Beside the form on a wide screen, never on a phone: the stops of the
  // route of the line, only to read, with what lies between them. The route
  // the ride takes, when its stops tell; else the first route of the line.
  // When the routes that count for the ride (routeFor) go different ways
  // between its stops, none: the first could be the one it did not take.
  let wide = false;
  const overview = region();
  function showOverview() {
    if (!wide) return overview.show([]);
    const number = lineTyped();
    const known = number === "" ? undefined : (meant ?? undefined);
    const ofLine = known ? book().routes.filter((route) => route.line_id === known.id) : [];
    const from = stopNamed(fromStop.input.value, fromStop.picked());
    const to = stopNamed(toStop.input.value, toStop.picked());
    const asked = known && from && to ? { line_id: known.id, from_stop_id: from.id, to_stop_id: to.id } : null;
    const doubt = asked !== null && routeInDoubt(ofLine, asked);
    const route = doubt ? undefined : ((asked ? routeFor(ofLine, asked) : undefined) ?? ofLine[0]);
    const said = (seconds: number | null, metres: number | null) =>
      metres === null && seconds === null
        ? t("routeForm.toFill")
        : [metres === null ? t("routeForm.distanceToFill") : formatDistance(metres, locale), seconds === null ? t("routeForm.durationToFill") : durationText(t, seconds)].join(" · ");
    const parts = route ? segmentsOnRoute(route.stop_ids, book().segments) : [];
    overview.show([
      card({
        title: route ? t("rideForm.overview", { line: number }) : t("rideForm.overviewHeading"),
        children: route
          ? [
              text(routeFacts(t, locale, route.stop_ids.length, stretchAlong(route.stop_ids, book().segments))),
              routeStops({
                label: t("routeForm.stopsOf", { line: number }),
                stops: route.stop_ids.map((id, at) => {
                  const segment = parts[at]?.segment ?? null;
                  return { name: stopName(id), segment: [said(segment?.duration_s ?? null, segment?.distance_m ?? null)] };
                }),
              }),
            ]
          : [
              text(
                number === "" ? t("rideForm.overviewPick") : doubt ? t("rideForm.overviewDoubt", { line: number }) : t("rideForm.overviewNone", { line: number }),
                { soft: true },
              ),
            ],
      }),
    ]);
  }

  function lineChanged() {
    // First whether this number asks bus or tram: the line that is meant
    // depends on it, and the answer to an earlier number says nothing here.
    // The overview follows through tripChanged.
    askMode(modeNeed(lineTyped()));
    meant = lineNamed(lineTyped());
    if (quick) setChoice(quick, meant?.public_number ?? null);
    colour = colourOf(meant);
    seeColour(meant);
    colourPicked = false;
    setChoice(colours, colour);
    showColours();
    line.setError(null);
    tripChanged();
  }

  const save = button({ label: editing ? t("rideForm.saveEdit") : t("rideForm.save"), type: "submit" });
  const fields = [date, line, fromStop, toStop, departure, arrival, departureDelay, arrivalDelay, distance, vehicle, note];
  // The id of a new ride, made once: a second try is the same ride. So with
  // a line or a stop the form makes: when the server made it and its answer
  // got lost, the next try sends the same id and finds it made, instead of a
  // second line or a stop whose name is taken.
  let rideId = editing?.id;
  const made = new Map<string, string>();
  const idFor = (what: string) => made.get(what) ?? made.set(what, app.newId()).get(what) ?? "";
  // The version the ride is written on: the one the form opened with, or
  // the one of a write of this form that came through.
  let rideVersion = editing?.version ?? 0;
  // The log of the writes of this save over its tries (pending-write.ts). A
  // write whose answer never came may have come through: the colour or the
  // ride that was on its way when a try failed without an answer of the API.
  // The next try reads first, and takes the version the server then has only
  // when that row holds what was sent. Otherwise the write never arrived, or
  // another device changed the row since, and that stays a conflict. A
  // refusal wrote nothing, so a version conflict stays one. A line or a stop
  // made with the id the form keeps needs no entry: sent again, it gives the
  // same answer.
  type Sent = { colour: { lineId: string; color: string } } | { ride: Omit<RideWrite, "base_version"> };
  const tries = pendingWrite<Sent>();

  // The words for a ride that is not kept, by what became of the try
  // (outcome.ts) and then by the code of the refusal.
  const notSaved = ({ code, outcome }: Failed<Sent>): string => {
    switch (outcome) {
      // A line, a stop or the colour got no answer: the ride itself was
      // never sent.
      case "unsure":
        return t("rideForm.error.notSaved");
      // The server answered in a shape this page does not know: it runs a
      // newer build (build.ts). A write it answered went through.
      case "updated":
        return t("app.outdated");
      // The form stays, with the ride in it. The next screen hears the same
      // from the API when it loads, and shows sign-in.
      case "signedOut":
        return t("rideForm.error.signedOut");
      default:
        break;
    }
    switch (code) {
      case "version_conflict":
      case "not_found":
        return t("rideForm.error.conflict");
      case "reference_not_found":
        return t("rideForm.error.gone");
      case "line_limit_reached":
        return t("rideForm.error.lineLimit");
      case "stop_limit_reached":
        return t("rideForm.error.stopLimit");
      default:
        // The server answered, and refused: the connection is not what
        // failed.
        return t("rideForm.error.refused");
    }
  };

  // A colour this save wrote that came through, by the id of its line.
  let colourKept: { lineId: string; color: string } | null = null;
  // The line on show, by its id, as a save would take it: the line that is
  // meant, else the one this form made for the number and kind on show. A
  // number and a kind alone do not tell two lines apart: another device can
  // give a line that number since.
  const lineOnShow = (): string | undefined => meant?.id ?? made.get(`line ${lineKey(lineTyped())} ${mode}`);
  // What this save kept before a try failed, said after the reason: a line
  // or a stop the form made, and a colour it wrote. A screen that writes
  // more than one row says what is kept (api/client.md, rule 7), and only
  // of what it shows now: a line or stop of an earlier try that was typed
  // over since is not on show, and a line counts by its id.
  const keptAlready = (): string | null => {
    const what: string[] = [];
    const typedStops = [fromStop, toStop].map((each) => nameKey(each.input.value));
    const onShow = lineOnShow();
    for (const [key, id] of made) {
      const line = key.startsWith("line ") ? client.line(id) : undefined;
      if (line && !line.deleted && line.id === onShow) what.push(t("rideForm.kept.line", { line: line.public_number }));
    }
    for (const [key, id] of made) {
      const stop = key.startsWith("stop ") ? client.stop(id) : undefined;
      if (stop && !stop.deleted && typedStops.includes(nameKey(stop.name))) what.push(t("rideForm.kept.stop", { stop: stop.name }));
    }
    const painted = colourKept === null ? undefined : client.colour(colourKept.lineId);
    const line = colourKept === null ? undefined : client.line(colourKept.lineId);
    if (painted && !painted.deleted && painted.color === colourKept?.color && line && !line.deleted && colour === painted.color && line.id === onShow) {
      what.push(t("rideForm.kept.colour", { line: line.public_number }));
    }
    return what.length === 0 ? null : t("rideForm.error.keptAlready", { what: new Intl.ListFormat(app.locale, { type: "conjunction" }).format(what) });
  };

  // Whether the ride the server has is the one this form sent.
  const holds = (known: Ride, sent: Omit<RideWrite, "base_version">) =>
    (Object.keys(sent) as (keyof typeof sent)[]).every((key) => known[key] === sent[key]);
  // A write of an earlier try whose answer never came, looked up in what a
  // next try just read: a row that holds what was sent came through, and the
  // next write builds on the version the server has. Also for a ride that
  // was new: once its write came through, another device reads it and may
  // change it before this try.
  const lookUp = (sent: Sent | null) => {
    if (sent && "colour" in sent) {
      const known = client.colour(sent.colour.lineId);
      if (known && !known.deleted && known.color === sent.colour.color) {
        colourSeen.set(sent.colour.lineId, known.version);
        colourKept = sent.colour;
      }
    }
    if (sent && "ride" in sent && rideId !== undefined) {
      const known = client.ride(rideId);
      if (known && !known.deleted && holds(known, sent.ride)) rideVersion = known.version;
    }
  };

  async function submitted() {
    if (save.disabled) return;
    // The ride as the form holds it at the click. What is typed while it is
    // on its way is no part of it.
    const at = {
      day: date.value(),
      number: lineTyped(),
      line: meant,
      mode,
      from: { name: nameWithoutControls(fromStop.input.value), picked: fromStop.picked() },
      to: { name: nameWithoutControls(toStop.input.value), picked: toStop.picked() },
      departure: departure.input.value.trim(),
      arrival: arrival.input.value.trim(),
      late: departureDelay.input.value,
      lateIn: arrivalDelay.input.value,
      distance: distance.input.value,
      detour: detour.input.checked,
      vehicle: withoutControls(vehicle.input.value).trim() || null,
      product: product.value() || null,
      note: withoutControls(note.input.value).trim() || null,
      colour: colourPicked ? colour : null,
    };
    // Once a try failed, the next one reads first what changed on the
    // server: a line or a stop that the failed try made is there, also when
    // its answer got lost and its name is written another way since. Reading
    // may fail as the try before it did; a write that is the same however
    // often it is sent then goes all the same. Only while a write of an
    // earlier try is still not known does the try send nothing: it fails,
    // once the fields are checked, with the reason of the read. A session
    // that is gone, or a newer build, is what the form says then, never
    // "check your connection" (step 0 of 3.9b).
    let readFailed: FailureCode | null = null;
    if (tries.failedBefore()) {
      setBusy(save, true);
      let before: BeforeTry<Sent> | null = null;
      try {
        before = await tries.readFirst(() => client.load());
      } catch (error) {
        readFailed = failureOf(error);
      }
      setBusy(save, false);
      if (!still()) return;
      // The lists offer the stops there are now.
      for (const each of [fromStop, toStop]) each.setOptions(stopOptions());
      offerLines();
      offerStops();
      if (before?.read) {
        forgetWiped(client, made);
        lookUp(before.unknown);
      }
    }

    ride.setError(null);
    for (const each of fields) each.setError(null);
    const wrong: Field[] = [];
    const complain = (where: Field, message: string) => {
      where.setError(message);
      wrong.push(where);
    };

    const { day, number } = at;
    if (day === null) complain(date, t("rideForm.error.date"));
    if (number === "") complain(line, t("rideForm.error.line"));
    else if (at.line === null) complain(line, t("rideForm.error.lineUnclear", { line: number }));
    const [fromName, toName] = [at.from.name, at.to.name];
    // The stop each name means: one that exists, or none yet. A name that
    // fits more than one stop is for the visitor to pick from the list.
    const [leavesFrom, arrivesAt] = [stopNamed(fromName, at.from.picked, opened.from), stopNamed(toName, at.to.picked, opened.to)];
    // A stop that was picked and is gone since, wiped on another device, is
    // for the visitor to pick or type again.
    const unclear = (picked: string | null) => (picked === null ? t("rideForm.error.stopUnclear") : t("rideForm.error.stopGone"));
    if (nameKey(fromName) === "") complain(fromStop, fromName === "" ? t("rideForm.error.from") : t("rideForm.error.stopName"));
    else if (leavesFrom === null) complain(fromStop, unclear(at.from.picked));
    if (nameKey(toName) === "") complain(toStop, toName === "" ? t("rideForm.error.to") : t("rideForm.error.stopName"));
    else if (arrivesAt === null) complain(toStop, unclear(at.to.picked));
    else if (nameKey(fromName) !== "" && leavesFrom !== null && (leavesFrom?.id ?? nameKey(fromName)) === (arrivesAt?.id ?? nameKey(toName))) {
      complain(toStop, t("rideForm.error.sameStop"));
    }
    const time = (where: Field, typed: string) => {
      const read = typed === "" ? null : parseClockTime(typed);
      if (typed !== "" && read === null) complain(where, t("rideForm.error.time"));
      return read;
    };
    const [leaves, arrives] = [time(departure, at.departure), time(arrival, at.arrival)];
    const delay = (where: Field, typed: string) => {
      const read = parseDelay(typed);
      if (read === undefined) complain(where, t("rideForm.error.delay"));
      return read ?? null;
    };
    const [late, lateIn] = [delay(departureDelay, at.late), delay(arrivalDelay, at.lateIn)];
    const metres = parseDistance(at.distance);
    if (metres === undefined) complain(distance, t("rideForm.error.distance"));
    if (wrong.length > 0 || day === null || metres === undefined) {
      ride.setError(t("rideForm.error.check"));
      wrong[0]?.input.focus();
      return;
    }

    // The first day of Turfer, read from the shared schema, and today: the
    // server refuses both, so nothing is sent.
    const early = RideWrite.shape.service_date.safeParse(day);
    if (!early.success && early.error.issues.some((issue) => ruleOf(issue) === "ride_before_first_day")) {
      await explainRule(app, "ride_before_first_day");
      return;
    }
    if (day > app.today()) {
      await explainRule(app, "ride_in_future");
      return;
    }

    setBusy(save, true);
    try {
      // Whether a write without an answer came through, only what the server
      // has can tell: without a read this try sends nothing, and the next one
      // looks again.
      if (readFailed !== null) throw new ApiFailure(readFailed);

      // The line that was meant at the click, by its id. A line that was new
      // then is looked up once more: an earlier try may have made it, and so
      // may another device since. A bus and a tram of one number are two
      // lines, each with its own id: a try as a tram after one as a bus is
      // not the same write. Bus or tram was asked for a line that is new, so
      // that answer decides, and two lines that fit it are never chosen
      // between.
      const newLine = `line ${lineKey(number)} ${at.mode}`;
      const fits = at.line ? [] : linesNumbered(number).filter((each) => each.mode === at.mode);
      const mine = fits.find((each) => each.id === made.get(newLine));
      if (!mine && fits.length > 1) {
        setBusy(save, false);
        complain(line, t("rideForm.error.lineUnclear", { line: number }));
        ride.setError(t("rideForm.error.check"));
        return;
      }
      const madeLine = async () => {
        const made = await client.putLine(idFor(newLine), { public_number: number, mode: at.mode, base_version: 0 });
        // A newer answer wiped it meanwhile: the line is gone, as if never made.
        if (made.deleted) throw new ApiFailure("not_found");
        return made;
      };
      const known: Line = at.line ?? mine ?? fits[0] ?? (await madeLine());
      // Looked up again: a stop the first try made may be in the book by now.
      const stop = async ({ name, picked }: { name: string; picked: string | null }, was: string | undefined) =>
        stopNamed(name, picked, was) ?? (await client.putStop(idFor(`stop ${nameKey(name)}`), { name, municipality: null, base_version: 0 }));
      const startsAt = await stop(at.from, opened.from);
      const endsAt = await stop(at.to, opened.to);
      const painting = at.colour;
      if (painting !== null && painting !== book().colours.get(known.id)) {
        // The version of the colour row this form saw. A line it never
        // showed, as one that is new at the click and found after a read,
        // has a row it never saw: version 0, so that a colour another device
        // gave the line meanwhile is a conflict, never overwritten.
        const base = colourSeen.get(known.id) ?? 0;
        const painted = await tries.send({ colour: { lineId: known.id, color: painting } }, () => client.paintLine(known.id, painting, base));
        colourSeen.set(known.id, painted.version);
        colourKept = { lineId: known.id, color: painting };
      }

      const asked = { line_id: known.id, from_stop_id: startsAt.id, to_stop_id: endsAt.id };
      const same = editing?.line_id === asked.line_id && editing.from_stop_id === asked.from_stop_id && editing.to_stop_id === asked.to_stop_id;
      const id = (rideId ??= app.newId());
      const before = book();
      const sent = {
        service_date: day,
        ...asked,
        // The route the ride took. A ride whose line and stops stay as they
        // were keeps its route, also one that was wiped since, and also no
        // route at all: another route that fits now is not the one it took.
        route_id: same ? editing.route_id : (routeFor(book().routes, asked)?.id ?? null),
        planned_departure: leaves,
        planned_arrival: arrives,
        departure_delay_min: late,
        arrival_delay_min: lateIn,
        distance_m: metres,
        detour: at.detour,
        vehicle_number: at.vehicle,
        wallet_item_id: at.product,
        note: at.note,
      };
      await tries.send({ ride: sent }, () => client.putRide(id, { ...sent, base_version: rideVersion }));
      // Someone who left the form meanwhile, by Cancel or Back, is on another
      // screen: the ride is kept, and they stay where they are.
      if (!still()) return;
      const reached = milestoneOf(shared, at.product, before, book(), app.today());
      app.go(ridesAddress);
      if (reached) celebrate();
      showToast({ kind: "success", text: reached ? cheerText(t, app.locale, reached) : t("rides.saved"), close: t("message.close") });
    } catch (error) {
      // Everything that was filled in stays, for another try. What the try
      // failed on, and whether it is known that it came through, is in the
      // log (pending-write.ts).
      const failed = tries.failed(error);
      const { code, outcome, about } = failed;
      // A colour another device chose meanwhile stays. The form reads it and
      // shows it, so that the next try keeps the ride and writes no colour,
      // unless the visitor picks one again, now knowing the other.
      let shown: string | null = null;
      if (code === "version_conflict" && about && "colour" in about) {
        const { lineId } = about.colour;
        const loaded = await client.load().then(
          () => true,
          () => false,
        );
        // The fields stayed open while it read: a line or a colour chosen
        // meanwhile is newer than what was read, and stays. So does bus or
        // tram answered meanwhile, which means another line of the number:
        // the colour read is not that line's. A line the form made itself
        // has no line meant by an id, so the answer is what tells it.
        const asAtTheClick = lineTyped() === at.number && mode === at.mode && colour === at.colour;
        if (loaded && still() && asAtTheClick) {
          colourSeen.set(lineId, client.colour(lineId)?.version ?? 0);
          colour = book().colours.get(lineId) ?? null;
          colourPicked = false;
          setChoice(colours, colour);
          showColours();
          shown = t("rideForm.error.colourConflict", { line: number });
        }
      }
      setBusy(save, false);
      if (!still()) return;
      // Beside the sentence above the buttons, a message that stays offers
      // to sign in again; the form stays until it is clicked, so that what is
      // typed can still be copied first (Beslissingen 2026-12-27, choice 8).
      if (outcome === "signedOut") {
        sayWrite({
          outcome,
          text: t("signIn.formStays"),
          close: t("message.close"),
          still,
          signIn: { label: t("signIn.again"), onClick: () => app.session.expired(), asked: true },
        });
      }
      // Why the ride is not kept, and then what of this save is.
      const also = keptAlready();
      const say = (why: string) => ride.setError(also === null ? why : `${why} ${also}`, outcome);
      const rule = rideRuleOf(code);
      if (rule) {
        await explainRule(app, rule);
        if (also !== null && still()) ride.setError(also, outcome);
      } else if (shown !== null) say(shown);
      // The server runs a newer build: this page cannot read what it kept,
      // and a new load of the page can (build.ts).
      else if (outcome === "updated") say(t("app.outdated"));
      // The ride itself got no answer: whether it is kept is not known, also
      // when the read before this try found the session gone.
      else if (failed.unsure && about && "ride" in about) say(t(outcome === "signedOut" ? "rideForm.error.unknownSignedOut" : "rideForm.error.unknown"));
      // A colour another device chose meanwhile, which the form could not
      // read, or which it did not show since the visitor chose another line
      // or colour while it read: the conflict is the reason, never the
      // connection.
      else if (about && "colour" in about && code === "version_conflict") say(t("rideForm.error.colourConflictUnread", { line: number }));
      else say(notSaved(failed));
    }
  }

  const ride = form({
    name: heading,
    children: [
      date.root,
      line.root,
      quick ? formWide(quick, quickHint) : null,
      modePlace.root,
      // Folded: a line gets its colour once, a ride is logged every day.
      formWide(disclosure({ summary: t("rideForm.colour"), children: [colours, hint(t("rideForm.colourHint"))] })),
      fromStop.root,
      toStop.root,
      departure.root,
      arrival.root,
      departureDelay.root,
      arrivalDelay.root,
      distance.root,
      product.root,
      vehicle.root,
      note.root,
      // What the form filled in or worked out, said in one place.
      formWide(detour.root, doubtHint, distanceHint, arrivalHint, travelTime),
    ],
    // Leaving unsaved goes back as Back does: to a stop a ride was started
    // at, else to the rides.
    actions: [save, buttonLink({ label: t("rideForm.cancel"), href: wayBack(ridesAddress), kind: "secondary", back: ridesAddress })],
    onSubmit: () => void submitted(),
  });
  // Whatever changes, the travel time follows.
  ride.root.addEventListener("input", showTravelTime);
  ride.root.addEventListener("change", showTravelTime);

  // A return starts with the distance of the way there. A ride that is
  // changed keeps what it has; its lists offer the stops of its line.
  if (!editing) tripChanged();
  else {
    offerLines();
    offerStops();
  }
  showColours();
  askMode(modeNeed(lineTyped()));
  showTravelTime();
  return columns([ride.root, overview.root], {
    onColumns: (count) => {
      wide = count > 1;
      showOverview();
    },
  });
}

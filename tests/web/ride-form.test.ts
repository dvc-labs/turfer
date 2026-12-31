// @vitest-environment happy-dom
// The form for a ride at /app/rides/new and /app/rides/edit: what it asks,
// what it fills in by itself, what it sends, and how it says that a ride
// cannot be kept. The server is the played API; e2e/rides.spec.ts drives the
// same form in real browsers.
import { stopPair } from "@turfer/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../apps/web/src/api.ts";
import { showNewRide, showRideEdit } from "../../apps/web/src/ride-form.ts";
import { appAround, dialog, fieldOf, lineOf, lines, named, network, rideOf, routeOf, segmentOf, still, stopOf, stops, submit, t, texts, toast, today, type } from "./app-fixture.ts";
import { type PlayedOptions, playedApi, playedFetch, playedId } from "./played-api.ts";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

async function open(options: Partial<PlayedOptions> = {}, search = "", show = showNewRide) {
  const api = playedApi({ today, ...network, ...options });
  const { app, went } = appAround(api, { search });
  await show(app, still);
  return { api, app, went };
}
const edit = (options: Partial<PlayedOptions>, search: string) => open(options, search, showRideEdit);

const radio = (name: string) => {
  // A line badge and a dot of colour carry their name for a screen reader.
  const nameOf = (label: Element | null) => label?.querySelector(".visually-hidden")?.textContent ?? label?.textContent;
  const found = [...document.querySelectorAll<HTMLInputElement>("input[type=radio]")].find(
    (candidate) => nameOf(document.querySelector(`label[for="${candidate.id}"]`)) === name,
  );
  if (!found) throw new Error(`No choice named ${name}`);
  return found;
};
const choose = (name: string) => {
  const choice = radio(name);
  choice.checked = true;
  choice.dispatchEvent(new Event("change", { bubbles: true }));
};
const hints = () => texts("form [role=status]").filter(Boolean);
// The colour of a line's badge in the quick choice, as it is on show.
const quickColour = (name: string) =>
  document.querySelector<HTMLElement>(`label[for="${radio(name).id}"] .line-badge`)?.style.getPropertyValue("--line-colour");
const formError = () => document.querySelector(".form__error")?.textContent;
const errorOf = (label: string) => document.getElementById(`${fieldOf(label).id}-error`)?.textContent;
// The options of the list under a field, as they are on show.
const listOf = (label: string) => [...(document.getElementById(fieldOf(label).getAttribute("aria-controls") ?? "")?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
const rideWrites = (api: ReturnType<typeof playedApi>) => api.calls.filter((call) => call.method === "PUT" && call.url.startsWith("/v1/rides/"));

// The ride most tests log: line 3 from the station to the market.
function fill() {
  type(fieldOf("Lijn"), "3");
  type(fieldOf("Van (halte)"), "Teststad Station");
  type(fieldOf("Naar (halte)"), "Teststad Markt");
  type(fieldOf("Gepland vertrek"), "742");
  type(fieldOf("Geplande aankomst"), "7:51");
}

// A new ride starts on time at both ends.
const plain = {
  service_date: today,
  line_id: lines.three.id,
  route_id: null,
  from_stop_id: stops.station.id,
  to_stop_id: stops.market.id,
  planned_departure: "07:42",
  planned_arrival: "07:51",
  departure_delay_min: 0,
  arrival_delay_min: 0,
  distance_m: null,
  detour: false,
  vehicle_number: null,
  wallet_item_id: null,
  note: null,
  base_version: 0,
};

describe("the form for a new ride", () => {
  it("asks for the ride with real labels, and starts on today with a single ticket", async () => {
    await open();

    expect(document.title).toBe("Turfer · nieuwe rit");
    expect(document.querySelector("h1")?.textContent).toBe("Nieuwe rit");
    expect(document.querySelector("form")?.getAttribute("aria-label")).toBe("Nieuwe rit");
    expect(texts("form label, form legend, form .field__label")).toEqual([
      "Datum",
      "Lijn",
      "Lijn snel kiezen",
      "3Lijn 3",
      "70aLijn 70a",
      "Kleur van de lijn",
      ...texts(".choice-group--swatches label"),
      "Van (halte)",
      "Naar (halte)",
      "Gepland vertrek",
      "Geplande aankomst",
      "Vertraging bij vertrek in minuten (optioneel)",
      "Vertraging bij aankomst in minuten (optioneel)",
      "Afstand in km (optioneel)",
      "Product",
      "Product",
      "Los ticket",
      "Voertuignummer (optioneel)",
      "Notitie (optioneel)",
      "Omleiding of extra route",
    ]);
    expect(fieldOf("Datum").value).toBe("21/12/2026");
    expect(radio("Los ticket").checked).toBe(true);
    expect(texts(".choice-group--swatches label")).toHaveLength(20);
  });

  // A line gets its colour once; a ride is logged every day.
  it("keeps the colours of the line folded until someone asks for them", async () => {
    await open();
    const folded = document.querySelector("form details");

    expect(folded?.querySelector("summary")?.textContent).toBe("Kleur van de lijn");
    expect(folded?.hasAttribute("open")).toBe(false);
    expect(folded?.querySelectorAll("input[type=radio]")).toHaveLength(20);
  });

  // As the route maker: Save is the main action of the page, after the card
  // of the form, with Annuleren beside it (Beslissingen 2026-12-30, choice
  // 1). It still keeps the ride with Enter in a field: it is the submit
  // button of the form, by its form attribute.
  it("has Rit bewaren as the one main action of the page, with Annuleren beside it, and a link back", async () => {
    await open();
    const form = document.querySelector<HTMLFormElement>("form[aria-label='Nieuwe rit']");

    expect(texts(".page-action .button-row > *")).toEqual(["Rit bewaren", "Annuleren"]);
    expect(form?.querySelector(".button-row")).toBeNull();
    expect(named("Rit bewaren").getAttribute("type")).toBe("submit");
    expect(named("Rit bewaren").getAttribute("form")).toBe(form?.id);
    expect(form?.id).not.toBe("");
    // The form stands in a card, as every form of Turfer.
    expect(form?.closest(".card")?.querySelector("h2")?.textContent).toBe("Rit");
    expect(document.querySelectorAll(".button--primary")).toHaveLength(1);
    expect(named("Annuleren").getAttribute("href")).toBe("/app/rides");
    expect(named("Terug").getAttribute("href")).toBe("/app/rides");
  });

  it("asks to sign in when nobody is signed in", async () => {
    await open({ signedIn: false });

    expect(named("Aanmelden met Google")).toBeTruthy();
    // No ride form; sign-in has one of its own, to register with Google.
    expect(document.querySelector('form[aria-label="Nieuwe rit"]')).toBeNull();
  });

  it("keeps a ride with one write, goes back to the rides and says it is kept", async () => {
    const { api, went } = await open();
    fill();
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.writes()).toEqual([`PUT /v1/rides/${playedId(901)}`]);
    expect(rideWrites(api)[0]?.body).toEqual(plain);
    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit bewaard");
    expect(toast()?.className).toContain("toast--success");
  });

  it("sends everything that was filled in", async () => {
    const pass = { id: playedId(40), kind: "own" as const, name: "Winterpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2027-02-28", minimum_rides: 10, version: 30, deleted: false };
    const { api, went } = await open({ wallet: [pass] });
    fill();
    type(fieldOf("Datum"), "20/12/2026");
    type(fieldOf("Vertraging bij vertrek in minuten (optioneel)"), "+3");
    type(fieldOf("Vertraging bij aankomst in minuten (optioneel)"), "-2");
    type(fieldOf("Afstand in km (optioneel)"), "6,5");
    type(fieldOf("Voertuignummer (optioneel)"), " 5512 ");
    type(fieldOf("Notitie (optioneel)"), "Druk");
    choose("Winterpas");
    fieldOf("Omleiding of extra route").click();
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toEqual({
      ...plain,
      service_date: "2026-12-20",
      departure_delay_min: 3,
      arrival_delay_min: -2,
      distance_m: 6500,
      vehicle_number: "5512",
      note: "Druk",
      wallet_item_id: pass.id,
      detour: true,
    });
  });

  it("limits a note to thirty characters and a line to twelve", async () => {
    await open();

    expect(fieldOf("Notitie (optioneel)").maxLength).toBe(30);
    expect(fieldOf("Lijn").maxLength).toBe(12);
    expect(fieldOf("Van (halte)").maxLength).toBe(60);
  });
});

// As in the artefact: a ride that brings its pass to a milestone is cheered,
// with confetti and words of its own, after the ride is kept. Every price is
// made up.
describe("a ride that brings its pass to a milestone", () => {
  const pass = { id: playedId(41), kind: "own" as const, name: "Winterpas", price_cents: 2750, first_day: "2026-12-01", last_day: "2027-01-31", minimum_rides: 8, version: 31, deleted: false };
  const priced = {
    ageGroups: [{ id: playedId(42), age_group_code: "invented", valid_from: "2026-12-01", version: 32, deleted: false }],
    tariffs: {
      age_groups: [{ code: "invented", min_age: null, max_age: null, sort_order: 1 }],
      products: [
        { code: "single", kind: "single" as const, rides: null, period_months: null },
        { code: "card", kind: "ride_card" as const, rides: 8, period_months: null },
      ],
      tariffs: [
        { product_code: "single", age_group_code: "invented", price_cents: 290, valid_from: "2026-01-01", valid_until: null },
        { product_code: "card", age_group_code: "invented", price_cents: 1900, valid_from: "2026-01-01", valid_until: null },
      ],
    },
  };
  // Rides on the pass already, each at its own hour of an earlier day.
  const onPass = (count: number) =>
    Array.from({ length: count }, (_, at) =>
      rideOf(10 + at, { service_date: "2026-12-10", planned_departure: `${String(6 + at).padStart(2, "0")}:00`, planned_arrival: null, wallet_item_id: pass.id }),
    );
  const motion = () => vi.stubGlobal("matchMedia", (query: string) => ({ matches: !query.includes("reduce"), media: query }));

  async function logOnPass(rides: number, options: Partial<PlayedOptions> = priced) {
    motion();
    const opened = await open({ wallet: [pass], rides: onPass(rides), ...options });
    // The shared data is read beside the form, never waited for.
    await vi.waitFor(() => expect(opened.api.calls.some((call) => call.url === "/v1/tariffs")).toBe(true));
    fill();
    choose("Winterpas");
    submit();
    await vi.waitFor(() => expect(opened.went).toEqual(["/app/rides"]));
    return opened;
  }

  it("cheers when the ride pays the pass back", async () => {
    await logOnPass(11);

    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Terugverdiend! Vanaf nu is elke rit winst.");
    expect(document.querySelector(".confetti")).not.toBeNull();
    vi.unstubAllGlobals();
  });

  it("cheers at the minimum, and when the pass beats single tickets first", async () => {
    await logOnPass(7);
    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Minimumdoel gehaald: 8 ritten!");

    document.body.replaceChildren();
    await logOnPass(9);
    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Goedkoper dan losse tickets van €\u00a02,90. Nog 2 ritten tot de rittenkaart.");
    vi.unstubAllGlobals();
  });

  // The tariffs are read beside the form: a ride is never held back by them.
  // Tariffs that do not fit their schema fail the read, as no answer does.
  it("keeps the ride and says only that, when the tariffs do not come", async () => {
    motion();
    const unreadable = { age_groups: "none", products: [], tariffs: [] } as unknown as typeof priced.tariffs;
    const opened = await open({ wallet: [pass], rides: onPass(11), ...priced, tariffs: unreadable });
    await vi.waitFor(() => expect(opened.api.calls.some((call) => call.url === "/v1/tariffs")).toBe(true));
    fill();
    choose("Winterpas");
    submit();
    await vi.waitFor(() => expect(opened.went).toEqual(["/app/rides"]));

    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit bewaard");
    expect(document.querySelector(".confetti")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("says only that the ride is kept when it reaches no milestone, or when there are no prices", async () => {
    await logOnPass(4);
    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit bewaard");
    expect(document.querySelector(".confetti")).toBeNull();

    document.body.replaceChildren();
    await logOnPass(11, { ...priced, ageGroups: [] });
    expect(toast()?.querySelector(".toast__text")?.textContent).toBe("Rit bewaard");
    expect(document.querySelector(".confetti")).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("the line of a ride", () => {
  it("is picked quickly from the lines of the account, and follows what is typed", async () => {
    await open();
    choose("Lijn 70a");
    expect(fieldOf("Lijn").value).toBe("70a");

    type(fieldOf("Lijn"), "3");
    expect(radio("Lijn 3").checked).toBe(true);

    type(fieldOf("Lijn"), "44");
    expect(radio("Lijn 3").checked).toBe(false);
    expect(radio("Lijn 70a").checked).toBe(false);
  });

  it("asks bus or tram only for a line that is new, and makes that line first", async () => {
    const { api, went } = await open();
    expect(document.querySelector("form")?.textContent).not.toContain("Soort voertuig");

    fill();
    type(fieldOf("Lijn"), "44");
    expect(texts("form legend")).toContain("Soort voertuig");
    expect(radio("Bus").checked).toBe(true);
    choose("Tram");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.writes()).toEqual([`PUT /v1/lines/${playedId(901)}`, `PUT /v1/rides/${playedId(902)}`]);
    expect(api.calls.find((call) => call.url.startsWith("/v1/lines/"))?.body).toEqual({ public_number: "44", mode: "tram", base_version: 0 });
    expect(rideWrites(api)[0]?.body).toMatchObject({ line_id: playedId(901) });
  });

  // A bus and a tram may carry the same number. Bus or tram then tells the
  // two lines apart, and no third line is made.
  describe("with a bus and a tram of the same number", () => {
    const tram = { ...lines.three, id: playedId(19), mode: "tram" as const, version: 9 };
    const both = { lines: [...network.lines, tram], stops: network.stops };

    it("asks which of the two, and takes that line", async () => {
      const { api, went } = await open(both);
      fill();

      expect(texts("form legend")).toContain("Soort voertuig");
      expect(document.querySelector("form")?.textContent).toContain(t("rideForm.modeHintBoth"));
      expect(radio("Bus").checked).toBe(true);
      // Each number once, in the list and in the quick choice.
      expect(texts(".choice-group--lines label")).toEqual(["3Lijn 3", "70aLijn 70a"]);

      choose("Tram");
      submit();
      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(api.writes()).toEqual([`PUT /v1/rides/${playedId(901)}`]);
      expect(rideWrites(api)[0]?.body).toMatchObject({ line_id: tram.id });
    });

    it("takes the bus when nothing else is chosen, and shows the colour of the line that is meant", async () => {
      const { api, went } = await open({ ...both, lineColors: [{ line_id: tram.id, color: "#E40521", version: 50, deleted: false }] });
      fill();
      expect(radio("Rood").checked).toBe(false);
      choose("Tram");
      expect(radio("Rood").checked).toBe(true);
      expect(quickColour("Lijn 3")).toBe("#E40521");
      choose("Bus");
      expect(radio("Rood").checked).toBe(false);
      expect(quickColour("Lijn 3")).toBe("");

      submit();
      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(rideWrites(api)[0]?.body).toMatchObject({ line_id: lines.three.id });
    });

    // The quick choice shows each number once: its badge shows the colour
    // of the line the form means, from the start.
    it("opens a ride of the tram with the colour of the tram on the badge of its number", async () => {
      const ride = rideOf(6, { line_id: tram.id });
      const colours = [
        { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false },
        { line_id: tram.id, color: "#E40521", version: 51, deleted: false },
      ];
      await open({ ...both, rides: [ride], lineColors: colours }, `?id=${ride.id}`, showRideEdit);

      expect(quickColour("Lijn 3")).toBe("#E40521");
      choose("Bus");
      expect(quickColour("Lijn 3")).toBe("#0056A4");
    });

    // The tram is answered while the form reads after a conflict on the
    // colour of the bus. The tram is the line on show by then: the colour
    // read for the bus is not put on it, nor on the badge of the number.
    it("keeps the colour of the tram on show when the tram is answered while it reads after a conflict on the bus", async () => {
      const colours = [
        { line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false },
        { line_id: tram.id, color: "#E40521", version: 51, deleted: false },
      ];
      const { api } = await open({ ...both, lineColors: colours });
      fill();
      choose("Rood");
      api.state.lineColors[0] = { line_id: lines.three.id, color: "#15882E", version: 500, deleted: false };
      const { promise, resolve } = Promise.withResolvers<void>();
      let waits = false;
      api.hooks.wait = (request) => {
        if (!request.url.startsWith("/v1/changes")) return undefined;
        waits = true;
        return promise;
      };
      submit();
      await vi.waitFor(() => expect(waits).toBe(true));
      choose("Tram");
      delete api.hooks.wait;
      resolve();
      await vi.waitFor(() => expect(named("Rit bewaren").hasAttribute("disabled")).toBe(false));

      expect(radio("Rood").checked).toBe(true);
      expect(radio("Groen").checked).toBe(false);
      expect(quickColour("Lijn 3")).toBe("#E40521");
      expect(formError()).toBe(t("rideForm.error.colourConflictUnread", { line: "3" }));
    });

    it("opens a ride of the tram on the tram, and keeps it there", async () => {
      const ride = rideOf(6, { line_id: tram.id });
      const { api, went } = await open({ ...both, rides: [ride] }, `?id=${ride.id}`, showRideEdit);

      expect(radio("Tram").checked).toBe(true);
      type(fieldOf("Geplande aankomst"), "7:55");
      submit();
      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(rideWrites(api)[0]?.body).toMatchObject({ line_id: tram.id });
    });

    it("asks nothing for a number that one line has", async () => {
      await open(both);
      type(fieldOf("Lijn"), "70a");

      expect(texts("form legend")).not.toContain("Soort voertuig");
    });
  });

  // Two lines of one number and one kind have nothing in the form to tell
  // them apart. A ride that is on the second of them stays there as long as
  // its line is not changed: saving a note must not move it to the first.
  it("keeps a ride on its own line when another line has the same number and kind", async () => {
    const twin = { ...lines.three, id: playedId(18), version: 8 };
    const ride = rideOf(7, { line_id: twin.id });
    const { api, went } = await open({ lines: [...network.lines, twin], stops: network.stops, rides: [ride] }, `?id=${ride.id}`, showRideEdit);

    expect(texts("form legend")).not.toContain("Soort voertuig");
    type(fieldOf("Notitie (optioneel)"), "Rustig");
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ line_id: twin.id, note: "Rustig" });
  });

  it("keeps the line of the way there for a return, when another line has the same number and kind", async () => {
    const twin = { ...lines.three, id: playedId(18), version: 8 };
    const out = rideOf(7, { line_id: twin.id, service_date: "2026-12-18" });
    const { api, went } = await open({ lines: [...network.lines, twin], stops: network.stops, rides: [out] }, `?return=${out.id}`);
    type(fieldOf("Gepland vertrek"), "17:05");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ line_id: twin.id });
  });

  // Bus or tram was asked for a number that is new. A number that one line
  // of the account carries needs no answer: the form shows that line at once,
  // with its quick choice and its colour, whatever was answered before.
  it("shows a line that needs no bus or tram, also after tram was chosen for a new number", async () => {
    await open({ lineColors: [{ line_id: lines.three.id, color: "#E40521", version: 50, deleted: false }] });
    type(fieldOf("Lijn"), "44");
    choose("Tram");

    type(fieldOf("Lijn"), "3");

    expect(radio("Lijn 3").checked).toBe(true);
    expect(radio("Rood").checked).toBe(true);
  });

  it("knows a line whatever the case it is typed in", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Lijn"), "70A");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ line_id: lines.seventy.id });
    expect(api.writes()).toHaveLength(1);
  });

  it("shows the colour of the line, and keeps another colour that is picked", async () => {
    const { api, went } = await open({ lineColors: [{ line_id: lines.three.id, color: "#E40521", version: 50, deleted: false }] });
    fill();
    expect(radio("Rood").checked).toBe(true);

    choose("Donkerblauw");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.writes()).toEqual([`PUT /v1/line-colors/${lines.three.id}`, `PUT /v1/rides/${playedId(901)}`]);
    expect(api.calls.find((call) => call.url.startsWith("/v1/line-colors/"))?.body).toEqual({ color: "#0056A4", base_version: 50 });
  });

  it("writes no colour when none is picked or the colour stays", async () => {
    const { api, went } = await open({ lineColors: [{ line_id: lines.three.id, color: "#E40521", version: 50, deleted: false }] });
    fill();
    choose("Rood");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.writes()).toEqual([`PUT /v1/rides/${playedId(901)}`]);
  });

  // Only a tram carried the number, so the form asked nothing and showed the
  // tram. Its first try failed, and another device made a bus of the number
  // since. The line of the first try is the line of the second: an answer
  // nobody gave decides nothing.
  it("keeps the line it showed for a second try, also when another line of the number came in between", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Lijn"), "70a");
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));
    // Not sure is a warning, in orange, as everywhere (L8 of the UI review
    // of 3.9a); it was a red error.
    expect(document.querySelector(".form__error")?.className).toBe("form__error form__error--warning");

    // The second try reads, and so has the bus in its book; it fails too.
    api.state.lines.push({ ...lines.seventy, id: playedId(17), mode: "bus", version: 500 });
    submit();
    await vi.waitFor(() => expect(rideWrites(api)).toHaveLength(2));
    await vi.waitFor(() => expect(named("Rit bewaren").hasAttribute("disabled")).toBe(false));
    expect(errorOf("Lijn")).toBe("");

    delete api.hooks.before;
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));

    expect(api.writes()).toEqual([`PUT /v1/rides/${playedId(901)}`, `PUT /v1/rides/${playedId(901)}`, `PUT /v1/rides/${playedId(901)}`]);
    expect(rideWrites(api).map((call) => (call.body as { line_id: string }).line_id)).toEqual([lines.seventy.id, lines.seventy.id, lines.seventy.id]);
    expect(api.state.rides).toMatchObject([{ line_id: lines.seventy.id }]);
  });

  // Bus was answered for a number that was new. A tram of the number that
  // another device made since is another line: the answer decides.
  it("makes the line it asked about, also when the other kind of the number came in between", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Lijn"), "44");
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));

    delete api.hooks.before;
    api.state.lines.push({ ...lines.three, id: playedId(17), public_number: "44", mode: "tram", version: 500 });
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));

    expect(api.state.lines.filter((known) => known.public_number === "44").map((known) => known.mode)).toEqual(["tram", "bus"]);
    expect(api.state.rides).toMatchObject([{ line_id: playedId(901) }]);
  });

  // Two lines of the number and the kind that was answered came in between:
  // nothing tells them apart, so neither is taken and no third is made.
  it("refuses a second try when two lines of the number and kind came in between, and makes no third", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Lijn"), "44");
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));

    delete api.hooks.before;
    api.state.lines.push({ ...lines.three, id: playedId(17), public_number: "44", version: 500 }, { ...lines.three, id: playedId(18), public_number: "44", version: 501 });
    const sent = api.writes().length;
    submit();
    await vi.waitFor(() => expect(errorOf("Lijn")).toBe(t("rideForm.error.lineUnclear", { line: "44" })));

    expect(api.writes()).toHaveLength(sent);
    expect(went).toEqual([]);
    expect(named("Rit bewaren").hasAttribute("disabled")).toBe(false);
  });

  // Two lines of one number and one kind can only come from the API. A new
  // ride cannot tell which is meant: the form says so, and takes neither.
  it("refuses a number that two lines of one kind carry, and sends nothing", async () => {
    const twin = { ...lines.three, id: playedId(18), version: 8 };
    const { api, went } = await open({ lines: [...network.lines, twin], stops: network.stops, lineColors: [{ line_id: lines.three.id, color: "#E40521", version: 50, deleted: false }] });
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Teststad Station");

    // Neither line is shown as the one that is meant.
    expect(radio("Rood").checked).toBe(false);
    // Said with every other field that is wrong, before anything is sent.
    submit();
    await vi.waitFor(() => expect(errorOf("Lijn")).toBe(t("rideForm.error.lineUnclear", { line: "3" })));
    expect(errorOf("Lijn")).toContain("twee lijnen 3 van dezelfde soort");
    expect(errorOf("Naar (halte)")).toBe(t("rideForm.error.to"));
    expect(formError()).toBe(t("form.check"));

    type(fieldOf("Naar (halte)"), "Teststad Markt");
    type(fieldOf("Gepland vertrek"), "742");
    submit();
    await new Promise((settle) => setTimeout(settle, 20));
    expect(errorOf("Lijn")).toBe(t("rideForm.error.lineUnclear", { line: "3" }));
    expect(api.writes()).toEqual([]);
    expect(went).toEqual([]);

    // Another line in the field is another question.
    type(fieldOf("Lijn"), "70a");
    expect(errorOf("Lijn")).toBe("");
  });

  // The line this form made is the line of its next try, also when another
  // device made one of the same number and kind meanwhile: the form knows
  // its own by the id it chose.
  it("takes the line an earlier try made, also when another device made one like it since", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Lijn"), "44");
    api.hooks.after = (request) => (request.method === "PUT" && request.url.startsWith("/v1/lines/") ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));

    // The line of the other device comes first in what the form reads.
    api.state.lines.push({ ...lines.three, id: playedId(17), public_number: "44", version: 500 });
    api.hooks.after = (request, given) => {
      if (!request.url.startsWith("/v1/changes")) return undefined;
      const body = given.body as { lines: unknown[] };
      return { status: 200, body: { ...body, lines: body.lines.toReversed() } };
    };
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));

    expect(api.state.lines.filter((known) => known.public_number === "44")).toHaveLength(2);
    expect(api.state.rides).toMatchObject([{ line_id: playedId(901) }]);
  });

  // A picked colour shows on the badge of its line in the quick choice at
  // once, so the visitor sees the pick take; it is written only when the
  // ride is kept. Another line puts the badge back to the colour it has.
  it("shows a picked colour on the quick badge of its line at once, and writes it only when the ride is kept", async () => {
    const { api, went } = await open({ lineColors: [{ line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false }] });
    fill();
    expect([quickColour("Lijn 3"), quickColour("Lijn 70a")]).toEqual(["#0056A4", ""]);

    choose("Rood");
    expect([quickColour("Lijn 3"), quickColour("Lijn 70a")]).toEqual(["#E40521", ""]);
    expect(api.writes()).toEqual([]);

    type(fieldOf("Lijn"), "70a");
    choose("Groen");
    expect([quickColour("Lijn 3"), quickColour("Lijn 70a")]).toEqual(["#0056A4", "#15882E"]);
    choose("Lijn 3");
    expect([quickColour("Lijn 3"), quickColour("Lijn 70a")]).toEqual(["#0056A4", ""]);

    choose("Rood");
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.writes()).toEqual([`PUT /v1/line-colors/${lines.three.id}`, `PUT /v1/rides/${playedId(901)}`]);
    expect(api.state.lineColors).toMatchObject([{ line_id: lines.three.id, color: "#E40521" }]);
  });

  // A colour is picked for the line on show. Another line in the field is
  // another line: the pick does not go with it.
  it("forgets a picked colour when the line changes", async () => {
    const { api, went } = await open({ lineColors: [{ line_id: lines.seventy.id, color: "#E40521", version: 50, deleted: false }] });
    fill();
    choose("Donkerblauw");
    type(fieldOf("Lijn"), "70a");
    expect(radio("Rood").checked).toBe(true);
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));

    // The colour on show is the line's own, which nobody picked: another
    // device may change it.
    delete api.hooks.before;
    api.state.lineColors[0] = { line_id: lines.seventy.id, color: "#15882E", version: 500, deleted: false };
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));

    expect(api.writes()).toEqual([`PUT /v1/rides/${playedId(901)}`, `PUT /v1/rides/${playedId(901)}`]);
    expect(api.state.lineColors).toMatchObject([{ color: "#15882E", version: 500 }]);
  });

  // The form showed the colour the line had. Nobody picked it, so it is not
  // the form's to write: a colour another device chose since stays.
  it("writes no colour that nobody picked, also on a second try after another device changed it", async () => {
    const { api, went } = await open({ lineColors: [{ line_id: lines.three.id, color: "#E40521", version: 50, deleted: false }] });
    fill();
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));

    delete api.hooks.before;
    api.state.lineColors[0] = { line_id: lines.three.id, color: "#0056A4", version: 500, deleted: false };
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));

    expect(api.writes().filter((write) => write.includes("/v1/line-colors/"))).toEqual([]);
    expect(api.state.lineColors).toMatchObject([{ color: "#0056A4", version: 500 }]);
  });

  // A colour that was picked is written on the version the form saw. What
  // another device chose meanwhile is a conflict, also on the next try after
  // a read: the form then shows that colour, and says how to go on.
  it("keeps the colour another device chose while a picked one was on its way, shows it and says so", async () => {
    const { api, went } = await open({ lineColors: [{ line_id: lines.three.id, color: "#E40521", version: 50, deleted: false }] });
    fill();
    choose("Donkerblauw");
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));

    delete api.hooks.before;
    api.state.lineColors[0] = { line_id: lines.three.id, color: "#15882E", version: 500, deleted: false };
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.colourConflict", { line: "3" })));
    // Another device was first: nothing was written, an error in red.
    expect(document.querySelector(".form__error")?.className).toBe("form__error");

    expect(api.calls.filter((call) => call.url.startsWith("/v1/line-colors/")).map((call) => call.body)).toEqual([
      { color: "#0056A4", base_version: 50 },
      { color: "#0056A4", base_version: 50 },
    ]);
    expect(api.state.lineColors).toMatchObject([{ color: "#15882E", version: 500 }]);
    expect(api.state.rides).toEqual([]);
    expect(went).toEqual([]);
    // The colour of the other device is on show, also on the badge of the
    // line, and the next try keeps the ride without writing a colour.
    expect(radio("Groen").checked).toBe(true);
    expect(quickColour("Lijn 3")).toBe("#15882E");
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.state.lineColors).toMatchObject([{ color: "#15882E", version: 500 }]);
    expect(api.state.rides).toHaveLength(1);
  });

  // The fields stay open while the form reads the colour of the other
  // device. A line or a colour chosen meanwhile is newer than that read:
  // it stays, and is written with the next try.
  describe("while it reads after a conflict of colours", () => {
    // Line 3 was red, blue is picked for it, and another device made it
    // green: the save is refused, and the read after it waits.
    async function reading() {
      const opened = await open({
        lineColors: [
          { line_id: lines.three.id, color: "#E40521", version: 50, deleted: false },
          { line_id: lines.seventy.id, color: "#FFCC00", version: 51, deleted: false },
        ],
      });
      const { api } = opened;
      fill();
      choose("Donkerblauw");
      api.state.lineColors[0] = { line_id: lines.three.id, color: "#15882E", version: 500, deleted: false };
      const { promise, resolve } = Promise.withResolvers<void>();
      let waits = false;
      api.hooks.wait = (request) => {
        if (!request.url.startsWith("/v1/changes")) return undefined;
        waits = true;
        return promise;
      };
      submit();
      await vi.waitFor(() => expect(waits).toBe(true));
      const read = async () => {
        delete api.hooks.wait;
        resolve();
        await vi.waitFor(() => expect(named("Rit bewaren").hasAttribute("disabled")).toBe(false));
      };
      return { ...opened, read };
    }
    const painted = (api: ReturnType<typeof playedApi>) => api.calls.filter((call) => call.url.startsWith("/v1/line-colors/")).map((call) => [call.url, call.body]);

    it.each([
      ["another colour", "Paars", "#8C2B87"],
      // The colour that was refused for line 3 is a new pick for line 70a.
      ["the same colour", "Donkerblauw", "#0056A4"],
    ])("keeps another line with %s picked for it", async (_name, pick, hex) => {
      const { api, went, read } = await reading();
      type(fieldOf("Lijn"), "70a");
      choose(pick);
      await read();

      // Nothing of the read is put over what was chosen since, and the form
      // does not say that it shows the other colour.
      expect(radio(pick).checked).toBe(true);
      expect(radio("Groen").checked).toBe(false);
      expect(formError()).toBe(t("rideForm.error.colourConflictUnread", { line: "3" }));
      expect(api.state.rides).toEqual([]);

      submit();
      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(painted(api)).toEqual([
        [`/v1/line-colors/${lines.three.id}`, { color: "#0056A4", base_version: 50 }],
        [`/v1/line-colors/${lines.seventy.id}`, { color: hex, base_version: 51 }],
      ]);
      expect(api.state.rides).toMatchObject([{ line_id: lines.seventy.id }]);
      expect(api.state.lineColors.find((row) => row.line_id === lines.three.id)).toMatchObject({ color: "#15882E", version: 500 });
    });

    // Another colour for the same line was picked before the form showed
    // the colour of the other device: it is written on the version the form
    // saw, so the conflict comes again, and then the form shows that colour.
    it("keeps another colour picked for the same line, and shows the other device's only once nothing was chosen meanwhile", async () => {
      const { api, went, read } = await reading();
      choose("Paars");
      await read();

      expect(radio("Paars").checked).toBe(true);
      expect(formError()).toBe(t("rideForm.error.colourConflictUnread", { line: "3" }));

      submit();
      await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.colourConflict", { line: "3" })));
      expect(radio("Groen").checked).toBe(true);
      expect(painted(api).map(([, body]) => body)).toEqual([
        { color: "#0056A4", base_version: 50 },
        { color: "#8C2B87", base_version: 50 },
      ]);
      expect(api.state.lineColors.find((row) => row.line_id === lines.three.id)).toMatchObject({ color: "#15882E", version: 500 });
      expect(went).toEqual([]);
    });
  });

  // After such a conflict the form saw the colour of the other device. A
  // colour picked again is written on that version: a conflict never stays
  // for good.
  it("writes a colour picked again after a conflict, on the version it then saw", async () => {
    const { api, went } = await open({ lineColors: [{ line_id: lines.three.id, color: "#E40521", version: 50, deleted: false }] });
    fill();
    choose("Donkerblauw");
    api.state.lineColors[0] = { line_id: lines.three.id, color: "#15882E", version: 500, deleted: false };
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.colourConflict", { line: "3" })));
    expect(radio("Groen").checked).toBe(true);

    choose("Donkerblauw");
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));

    expect(api.calls.filter((call) => call.url.startsWith("/v1/line-colors/")).map((call) => call.body)).toEqual([
      { color: "#0056A4", base_version: 50 },
      { color: "#0056A4", base_version: 500 },
    ]);
    expect(api.state.lineColors).toMatchObject([{ color: "#0056A4" }]);
  });

  // The server wrote the colour and its answer got lost. The next try reads
  // first and finds the colour it sent: another colour that is picked then
  // goes on the version of that write, not on the one the form opened with.
  // A line that is new: the first try makes it and paints it, and the ride
  // itself gets no answer. Another device paints the line meanwhile. The
  // next try meets the conflict on the colour, shows the colour of the
  // other device, and the try after that keeps the ride. (Review of Codex:
  // the line meant stayed none for a line made by the form, and every try
  // kept meeting the conflict.)
  it("shows the colour of another device for a line it made, after a conflict, and keeps the ride after that", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Lijn"), "99");
    choose("Rood");
    api.hooks.before = (request) => (request.url.startsWith("/v1/rides/") ? { status: 500, body: { code: "internal_error" } } : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(`${t("rideForm.error.unknown")} Wel bewaard: lijn 99 en de kleur van lijn 99.`));
    delete api.hooks.before;
    const made = api.state.lines.find((line) => line.public_number === "99");
    const painted = api.state.lineColors.findIndex((row) => row.line_id === made?.id);
    expect(painted).toBeGreaterThanOrEqual(0);
    api.state.lineColors[painted] = { line_id: made?.id ?? "", color: "#15882E", version: 900, deleted: false };

    submit();
    await vi.waitFor(() => expect(formError()).toBe(`${t("rideForm.error.colourConflict", { line: "99" })} Wel bewaard: lijn 99.`));
    expect(radio("Groen").checked).toBe(true);

    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.state.rides).toMatchObject([{ line_id: made?.id }]);
    expect(api.state.lineColors[painted]).toMatchObject({ color: "#15882E", version: 900 });
  });

  it("builds the next try on a colour whose answer got lost", async () => {
    const { api, went } = await open({ lineColors: [{ line_id: lines.three.id, color: "#E40521", version: 50, deleted: false }] });
    fill();
    choose("Donkerblauw");
    api.hooks.after = (request) => (request.url.startsWith("/v1/line-colors/") ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));
    const written = api.state.lineColors[0]?.version;

    delete api.hooks.after;
    choose("Rood");
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));

    expect(api.calls.filter((call) => call.url.startsWith("/v1/line-colors/")).map((call) => call.body)).toEqual([
      { color: "#0056A4", base_version: 50 },
      { color: "#E40521", base_version: written },
    ]);
    expect(api.state.lineColors).toMatchObject([{ color: "#E40521" }]);
  });

  // Without a read nothing says whether the colour came through: that try
  // sends nothing.
  it("sends nothing after a colour without an answer while it cannot read", async () => {
    const { api, went } = await open({ lineColors: [{ line_id: lines.three.id, color: "#E40521", version: 50, deleted: false }] });
    fill();
    choose("Donkerblauw");
    api.hooks.after = (request) => (request.url.startsWith("/v1/line-colors/") ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));

    delete api.hooks.after;
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    const sent = api.writes().length;
    choose("Rood");
    submit();
    await vi.waitFor(() => expect(api.calls.filter((call) => call.url.startsWith("/v1/changes"))).toHaveLength(2));
    await vi.waitFor(() => expect(named("Rit bewaren").hasAttribute("disabled")).toBe(false));

    expect(api.writes()).toHaveLength(sent);
    expect(formError()).toBe(t("rideForm.error.notSaved"));
    expect(went).toEqual([]);
  });
});

describe("the stops of a ride", () => {
  it("offers the stops of the account, and takes one typed in another way", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Van (halte)"), "teststad  STATION");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.writes()).toEqual([`PUT /v1/rides/${playedId(901)}`]);
    expect(rideWrites(api)[0]?.body).toMatchObject({ from_stop_id: stops.station.id });
  });

  it("makes a stop that is new, with the name as it was typed", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Naar (halte)"), "  Teststad Jubileumlaan (Verenigde-Natieslaan) ");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.writes()).toEqual([`PUT /v1/stops/${playedId(901)}`, `PUT /v1/rides/${playedId(902)}`]);
    expect(api.calls.find((call) => call.url.startsWith("/v1/stops/"))?.body).toEqual({
      name: "Teststad Jubileumlaan (Verenigde-Natieslaan)",
      municipality: null,
      base_version: 0,
    });
    expect(rideWrites(api)[0]?.body).toMatchObject({ to_stop_id: playedId(901) });
  });

  // build.ts: a save that the server answered in a shape this page does not
  // know went through. The page runs an older build than the server: the
  // form says so, never that the ride was not kept.
  it("says that Turfer was updated when the server answers a save in a shape it does not know", async () => {
    const api = playedApi({ today, ...network });
    const { app } = appAround(api);
    await showNewRide({ ...app, client: createClient(playedFetch(api), () => true) }, still);
    fill();
    api.hooks.after = (request) => (request.method === "PUT" && request.url.startsWith("/v1/rides/") ? { status: 200, body: { shape: "of a newer build" } } : undefined);
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("app.outdated")));
    expect(api.state.rides).toHaveLength(1);
  });

  // Review of #77: some apps put marks around a copied name, and a stray
  // control character can come along. Nobody sees them, and the server
  // refuses them; the form sends what the field shows (a run of them in a
  // name as a space, so that the name keeps its key).
  it("sends a pasted name, number, note and line without the characters nobody sees", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Lijn"), "\u20683\u2069");
    type(fieldOf("Naar (halte)"), "\u2068Teststad\u202eHoek\u2069");
    type(fieldOf("Voertuignummer (optioneel)"), "55\u000712");
    type(fieldOf("Notitie (optioneel)"), "\u2068Lijn 4\u2069 vol\u001b");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.calls.find((call) => call.url.startsWith("/v1/stops/"))?.body).toEqual({ name: "Teststad Hoek", municipality: null, base_version: 0 });
    expect(rideWrites(api)[0]?.body).toMatchObject({ line_id: lines.three.id, vehicle_number: "5512", note: "Lijn 4 vol" });
  });

  // As at De Lijn, what stands between brackets is part of the name of a
  // stop: "Gent Jan van Gentstraat (Dampoortstraat)". A stop is shown by its
  // name alone; a municipality that came with it through the API is a second
  // line in the list, never brackets after the name.
  describe("with stops that carry one name", () => {
    const market = (n: number, municipality: string) => ({ id: playedId(30 + n), name: "Markt", municipality, version: 30 + n, deleted: false });
    const [inTeststad, inVoorbeeldgem] = [market(1, "Teststad"), market(2, "Voorbeeldgem")];
    const twins = { lines: network.lines, stops: [...network.stops, inTeststad, inVoorbeeldgem] };
    const options = () => listOf("Naar (halte)").map((option) => option.textContent);
    const pick = (text: string) => {
      const option = listOf("Naar (halte)").find((candidate) => candidate.textContent === text);
      if (!option) throw new Error(`No option ${text}`);
      option.click();
    };

    it("refuses a name that fits more than one stop, and sends nothing", async () => {
      const { api, went } = await open(twins);
      fill();
      type(fieldOf("Naar (halte)"), "Markt");
      submit();

      expect(errorOf("Naar (halte)")).toBe(t("network.error.stopUnclear"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(api.writes()).toEqual([]);
      expect(went).toEqual([]);
    });

    it("tells them apart in the list by their municipality, and takes the one that is picked", async () => {
      const { api, went } = await open(twins);
      fill();
      type(fieldOf("Naar (halte)"), "markt");
      expect(options()).toEqual(["Markt, Teststad", "Markt, Voorbeeldgem", "Teststad Markt"]);
      pick("Markt, Voorbeeldgem");
      expect(fieldOf("Naar (halte)").value).toBe("Markt");
      submit();

      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(api.writes()).toEqual([`PUT /v1/rides/${playedId(901)}`]);
      expect(rideWrites(api)[0]?.body).toMatchObject({ to_stop_id: inVoorbeeldgem.id });
    });

    // From the screen of a stop, "Nieuwe rit vanaf hier": the form opens
    // with that stop at Van, by its id, also where another stop carries its
    // name. A stop that is not there leaves Van empty.
    it("opens at the stop it was opened from, by its id", async () => {
      const { api, went } = await open(twins, `?from=${inVoorbeeldgem.id}`);
      expect(fieldOf("Van (halte)").value).toBe("Markt");
      type(fieldOf("Lijn"), "3");
      type(fieldOf("Naar (halte)"), "Teststad Station");
      type(fieldOf("Gepland vertrek"), "742");
      submit();

      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(rideWrites(api)[0]?.body).toMatchObject({ from_stop_id: inVoorbeeldgem.id, to_stop_id: stops.station.id });
    });

    it("opens with Van empty for a stop that is not there, or wiped", async () => {
      await open({ ...twins, stops: [...twins.stops.filter((stop) => stop.id !== inTeststad.id), { ...inTeststad, deleted: true }] }, `?from=${inTeststad.id}`);
      expect(fieldOf("Van (halte)").value).toBe("");

      document.body.replaceChildren();
      await open(twins, `?from=${playedId(990)}`);
      expect(fieldOf("Van (halte)").value).toBe("");
    });

    it("keeps a ride on its own stop while the stop is not changed", async () => {
      const ride = rideOf(8, { to_stop_id: inVoorbeeldgem.id });
      const { api, went } = await open({ ...twins, rides: [ride] }, `?id=${ride.id}`, showRideEdit);
      expect(fieldOf("Naar (halte)").value).toBe("Markt");
      type(fieldOf("Notitie (optioneel)"), "Rustig");
      submit();

      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(rideWrites(api)[0]?.body).toMatchObject({ to_stop_id: inVoorbeeldgem.id });
    });

    // Typing the same name again drops the pick, but not the ride's own stop.
    it("keeps a ride on its own stop when its name is typed again", async () => {
      const ride = rideOf(8, { to_stop_id: inVoorbeeldgem.id });
      const { api, went } = await open({ ...twins, rides: [ride] }, `?id=${ride.id}`, showRideEdit);
      type(fieldOf("Naar (halte)"), "Markt");
      type(fieldOf("Notitie (optioneel)"), "Rustig");
      submit();

      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(rideWrites(api)[0]?.body).toMatchObject({ to_stop_id: inVoorbeeldgem.id, note: "Rustig" });
    });

    it("moves a ride to the other stop of the name when that one is picked", async () => {
      const ride = rideOf(8, { to_stop_id: inVoorbeeldgem.id });
      const { api, went } = await open({ ...twins, rides: [ride] }, `?id=${ride.id}`, showRideEdit);
      type(fieldOf("Naar (halte)"), "markt");
      pick("Markt, Teststad");
      submit();

      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(rideWrites(api)[0]?.body).toMatchObject({ to_stop_id: inTeststad.id });
    });
  });

  // "Foo (Bar)" is a stop of that whole name, and Foo with the municipality
  // Bar another stop: both can be picked, and typed.
  describe("with a name in brackets and a municipality", () => {
    const inBar = { id: playedId(31), name: "Foo", municipality: "Bar", version: 31, deleted: false };
    const fooBar = { id: playedId(32), name: "Foo (Bar)", municipality: null, version: 32, deleted: false };
    const alike = { lines: network.lines, stops: [...network.stops, inBar, fooBar] };

    it.each([
      ["Foo (Bar)", fooBar.id],
      ["Foo", inBar.id],
    ])("takes the stop whose name is written as %s", async (typed, id) => {
      const { api, went } = await open(alike);
      fill();
      type(fieldOf("Naar (halte)"), typed);
      submit();

      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(api.writes()).toEqual([`PUT /v1/rides/${playedId(901)}`]);
      expect(rideWrites(api)[0]?.body).toMatchObject({ to_stop_id: id });
    });

    it("offers both in the list, each under its own name", async () => {
      await open(alike);
      type(fieldOf("Naar (halte)"), "foo");

      expect(listOf("Naar (halte)").map((option) => option.textContent)).toEqual(["Foo, Bar", "Foo (Bar)"]);
    });

    // Written exactly as one of them, it is that one, though without
    // capitals and punctuation it fits another as well.
    it("takes the stop that is written exactly as typed when another fits without punctuation", async () => {
      const dashed = { id: playedId(33), name: "Foo-Bar", municipality: "Baz", version: 33, deleted: false };
      const { api, went } = await open({ ...alike, stops: [...alike.stops, dashed] });
      fill();
      type(fieldOf("Naar (halte)"), "Foo-Bar");
      submit();

      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(api.writes()).toEqual([`PUT /v1/rides/${playedId(901)}`]);
      expect(rideWrites(api)[0]?.body).toMatchObject({ to_stop_id: dashed.id });
    });

    it("asks to pick from the list when what is typed fits two names, and sends nothing", async () => {
      const dashed = { id: playedId(33), name: "Foo-Bar", municipality: "Baz", version: 33, deleted: false };
      const { api } = await open({ ...alike, stops: [...alike.stops, dashed] });
      fill();
      type(fieldOf("Naar (halte)"), "foo bar");
      submit();

      expect(errorOf("Naar (halte)")).toBe(t("network.error.stopUnclear"));
      expect(api.writes()).toEqual([]);
    });
  });
});

// Once a line is chosen, the lists offer the stops of its routes, in the
// order of the route, and at Naar the stops after the boarding stop in each
// direction. Another stop can always be typed: a detour, or a stop that is
// new. The lists choose nothing and fill nothing in.
describe("the stops on offer once a line is chosen", () => {
  const bridge = stopOf(4, "Teststad Brug");
  const mill = stopOf(5, "Teststad Molenstraat");
  const park = stopOf(6, "Teststad Park");
  // A route each way: the bridge only on the way there, the mill only on
  // the way back, as with a one-way street. The route back comes first in
  // the book, changed before the route there; the lists follow the routes
  // as their screen shows them, by the name of their first stop.
  const there = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, bridge.id, stops.church.id]);
  const back = routeOf(2, lines.three.id, [stops.church.id, mill.id, stops.market.id, stops.station.id], { version: 290 });
  const both = { stops: [...network.stops, bridge, mill, park], routes: [back, there] };
  const everyStop = ["Teststad Brug", "Teststad Markt", "Teststad Molenstraat", "Teststad Park", "Teststad Station", "Voorbeeldgem Kerk"];
  const ofLine3 = ["Teststad Station", "Teststad Markt", "Teststad Molenstraat", "Teststad Brug", "Voorbeeldgem Kerk"];

  const key = (input: HTMLInputElement, name: string) => input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  // The list under a field as it is on show: each group by its heading with
  // its stops, or the heading of the field over every stop.
  const groupsOf = (label: string) => {
    const list = document.getElementById(fieldOf(label).getAttribute("aria-controls") ?? "");
    const optionsIn = (scope: Element) => [...scope.querySelectorAll("[role=option]")].map((option) => option.textContent);
    const groups = [...(list?.querySelectorAll("[role=group]") ?? [])];
    if (groups.length > 0) return groups.map((group) => [document.getElementById(group.getAttribute("aria-labelledby") ?? "")?.textContent, ...optionsIn(group)]);
    const heading = list?.parentElement?.querySelector<HTMLElement>(":scope > .popup__heading");
    return list && optionsIn(list).length > 0 ? [[heading && !heading.hidden ? heading.textContent : null, ...optionsIn(list)]] : [];
  };
  // The whole list, as its button opens it, whatever stands in the field.
  const offered = (label: string) => {
    const input = fieldOf(label);
    key(input, "Escape");
    input.closest(".field")?.querySelector<HTMLButtonElement>(".field__toggle")?.click();
    const shown = groupsOf(label);
    key(input, "Escape");
    return shown;
  };
  const pick = (label: string, text: string) => {
    const option = listOf(label).find((candidate) => candidate.textContent === text);
    if (!option) throw new Error(`No option ${text}`);
    option.click();
  };

  it("offers every stop of the account while no line is chosen", async () => {
    await open(both);

    expect(offered("Van (halte)")).toEqual([["Je haltes", ...everyStop]]);
    expect(offered("Naar (halte)")).toEqual([["Je haltes", ...everyStop]]);
  });

  it("offers at Van the stops of the line in the order of its routes, once its number is typed or picked quickly", async () => {
    await open(both);
    type(fieldOf("Lijn"), "3");
    expect(offered("Van (halte)")).toEqual([["Haltes van lijn 3", ...ofLine3]]);

    type(fieldOf("Lijn"), "");
    expect(offered("Van (halte)")).toEqual([["Je haltes", ...everyStop]]);

    choose("Lijn 3");
    expect(offered("Van (halte)")).toEqual([["Haltes van lijn 3", ...ofLine3]]);
  });

  it("offers at Naar the stops after the boarding stop, in each direction under the stop it ends at", async () => {
    await open(both);
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Teststad Markt");

    expect(offered("Naar (halte)")).toEqual([
      ["Richting Voorbeeldgem Kerk", "Teststad Brug", "Voorbeeldgem Kerk"],
      ["Richting Teststad Station", "Teststad Station"],
    ]);

    type(fieldOf("Van (halte)"), "voorbeeldgem kerk");
    expect(offered("Naar (halte)")).toEqual([["Richting Teststad Station", "Teststad Molenstraat", "Teststad Markt", "Teststad Station"]]);
  });

  // Only one direction typed in: the way back is a ride all the same.
  it("offers the way back from a stop that is the last of every route it is on", async () => {
    await open({ ...both, routes: [there] });
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Voorbeeldgem Kerk");

    expect(offered("Naar (halte)")).toEqual([["Richting Teststad Station", "Teststad Brug", "Teststad Markt", "Teststad Station"]]);
  });

  it("offers at Naar the stops of the line while the boarding stop is empty, new, or on no route of the line", async () => {
    await open(both);
    type(fieldOf("Lijn"), "3");
    expect(offered("Naar (halte)")).toEqual([["Haltes van lijn 3", ...ofLine3]]);

    for (const boarding of ["Teststad Park", "Teststad Nieuw"]) {
      type(fieldOf("Van (halte)"), boarding);
      expect(offered("Naar (halte)")).toEqual([["Haltes van lijn 3", ...ofLine3]]);
    }
  });

  // A route of that one stop leads nowhere from it.
  it("offers at Naar the other stops of the line from a stop whose only route is that stop", async () => {
    await open({ ...both, routes: [back, there, routeOf(3, lines.three.id, [park.id])] });
    type(fieldOf("Lijn"), "3");
    expect(offered("Van (halte)")).toEqual([["Haltes van lijn 3", "Teststad Park", ...ofLine3]]);

    type(fieldOf("Van (halte)"), "Teststad Park");
    expect(offered("Naar (halte)")).toEqual([["Haltes van lijn 3", ...ofLine3]]);
  });

  it("offers every stop at Naar from a stop whose only route of the line is that stop alone", async () => {
    await open({ ...both, routes: [routeOf(3, lines.three.id, [park.id])] });
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Teststad Park");

    expect(offered("Naar (halte)")).toEqual([["Je haltes", ...everyStop]]);
    type(fieldOf("Naar (halte)"), "station");
    expect(groupsOf("Naar (halte)")).toEqual([["Je haltes", "Teststad Station"]]);
  });

  it("offers every stop for a line without a route, and for a line that is new", async () => {
    await open(both);
    for (const number of ["70a", "99"]) {
      type(fieldOf("Lijn"), number);
      expect(offered("Van (halte)")).toEqual([["Je haltes", ...everyStop]]);
      expect(offered("Naar (halte)")).toEqual([["Je haltes", ...everyStop]]);
    }
  });

  // Bus or tram shows the bus until the tram is chosen: the line the form
  // means, as its colour and the overview beside it follow.
  it("follows bus or tram for a number that a bus and a tram carry", async () => {
    await open({ ...both, lines: [...network.lines, lineOf(3, "3", "tram")] });
    type(fieldOf("Lijn"), "3");
    expect(offered("Van (halte)")).toEqual([["Haltes van lijn 3", ...ofLine3]]);

    choose("Tram");
    expect(offered("Van (halte)")).toEqual([["Je haltes", ...everyStop]]);
    choose("Bus");
    expect(offered("Van (halte)")).toEqual([["Haltes van lijn 3", ...ofLine3]]);
  });

  it("offers every stop when two lines of one number and kind leave the line unclear", async () => {
    await open({ ...both, lines: [...network.lines, lineOf(3, "3")] });
    type(fieldOf("Lijn"), "3");

    expect(offered("Van (halte)")).toEqual([["Je haltes", ...everyStop]]);
  });

  it("finds a stop on no route of the line by typing, among the other stops, and takes it", async () => {
    const { api, went } = await open(both);
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "teststad m");
    expect(groupsOf("Van (halte)")).toEqual([["Haltes van lijn 3", "Teststad Markt", "Teststad Molenstraat"]]);

    type(fieldOf("Van (halte)"), "park");
    expect(groupsOf("Van (halte)")).toEqual([["Andere haltes", "Teststad Park"]]);
    pick("Van (halte)", "Teststad Park");
    type(fieldOf("Naar (halte)"), "Teststad Markt");
    type(fieldOf("Gepland vertrek"), "742");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.writes()).toEqual([`PUT /v1/rides/${playedId(901)}`]);
    expect(rideWrites(api)[0]?.body).toMatchObject({ line_id: lines.three.id, from_stop_id: park.id, to_stop_id: stops.market.id, route_id: null });
  });

  // api/client.md, part 4: the form fills in only what was typed before,
  // and never replaces what was typed.
  it("fills in no stop, also when one is left on offer, and keeps what is typed when the line changes", async () => {
    await open({ ...both, routes: [routeOf(3, lines.three.id, [stops.station.id, stops.market.id])] });
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Teststad Station");

    expect(offered("Naar (halte)")).toEqual([["Richting Teststad Markt", "Teststad Markt"]]);
    expect(fieldOf("Naar (halte)").value).toBe("");

    type(fieldOf("Naar (halte)"), "Teststad Park");
    type(fieldOf("Lijn"), "70a");
    expect([fieldOf("Van (halte)").value, fieldOf("Naar (halte)").value]).toEqual(["Teststad Station", "Teststad Park"]);
  });

  describe("with stops that carry one name, on no route of the line", () => {
    const market = (n: number, municipality: string) => ({ id: playedId(30 + n), name: "Markt", municipality, version: 30 + n, deleted: false });
    const [inTeststad, inVoorbeeldgem] = [market(1, "Teststad"), market(2, "Voorbeeldgem")];
    const twins = { ...both, stops: [...both.stops, inTeststad, inVoorbeeldgem] };

    it("keeps a stop picked among the other stops when the line changes", async () => {
      const { api, went } = await open(twins);
      fill();
      type(fieldOf("Naar (halte)"), "markt");
      expect(groupsOf("Naar (halte)")).toEqual([
        ["Richting Voorbeeldgem Kerk", "Teststad Markt"],
        ["Andere haltes", "Markt, Teststad", "Markt, Voorbeeldgem"],
      ]);
      pick("Naar (halte)", "Markt, Voorbeeldgem");
      type(fieldOf("Lijn"), "70a");
      type(fieldOf("Lijn"), "3");
      submit();

      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(rideWrites(api)[0]?.body).toMatchObject({ line_id: lines.three.id, to_stop_id: inVoorbeeldgem.id });
    });

    // api/client.md, part 3: a change starts from the ids of the ride.
    it("keeps the stops of a ride that is changed, also off the routes of its line, and offers the stops of its line", async () => {
      const ride = rideOf(8, { from_stop_id: park.id, to_stop_id: inVoorbeeldgem.id });
      const { api, went } = await edit({ ...twins, rides: [ride] }, `?id=${ride.id}`);

      expect([fieldOf("Van (halte)").value, fieldOf("Naar (halte)").value]).toEqual(["Teststad Park", "Markt"]);
      expect(offered("Van (halte)")).toEqual([["Haltes van lijn 3", ...ofLine3]]);
      expect(offered("Naar (halte)")).toEqual([["Haltes van lijn 3", ...ofLine3]]);
      type(fieldOf("Notitie (optioneel)"), "Omgeleid");
      submit();

      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(rideWrites(api)[0]?.body).toMatchObject({ from_stop_id: park.id, to_stop_id: inVoorbeeldgem.id, note: "Omgeleid" });
    });
  });

  // A next try reads what changed on the server first: a route that another
  // device made meanwhile is on offer from then on.
  it("offers the stops of a route that another device made while a try failed", async () => {
    const { api } = await open(both);
    fill();
    type(fieldOf("Lijn"), "70a");
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));
    expect(offered("Van (halte)")).toEqual([["Je haltes", ...everyStop]]);

    api.state.routes.push(routeOf(5, lines.seventy.id, [stops.church.id, stops.market.id], { version: 500 }));
    submit();
    await vi.waitFor(() => expect(rideWrites(api)).toHaveLength(2));
    await vi.waitFor(() => expect(named("Rit bewaren").hasAttribute("disabled")).toBe(false));

    expect(offered("Van (halte)")).toEqual([["Haltes van lijn 70a", "Voorbeeldgem Kerk", "Teststad Markt"]]);
    expect(offered("Naar (halte)")).toEqual([["Haltes van lijn 70a", "Voorbeeldgem Kerk", "Teststad Markt"]]);
  });

  it("offers a return the stops after where it starts", async () => {
    const ride = rideOf(1, { from_stop_id: stops.station.id, to_stop_id: stops.church.id, route_id: there.id });
    await open({ ...both, rides: [ride] }, `?return=${ride.id}`);

    expect(fieldOf("Van (halte)").value).toBe("Voorbeeldgem Kerk");
    expect(offered("Van (halte)")).toEqual([["Haltes van lijn 3", ...ofLine3]]);
    expect(offered("Naar (halte)")).toEqual([["Richting Teststad Station", "Teststad Molenstraat", "Teststad Markt", "Teststad Station"]]);
  });
});

// The quick choice offers the lines that stop where the ride boards, once
// Van names a stop: by the routes of the account and the rides from and to
// that stop, as the screen of the stop lists them. It chooses nothing, and
// a line can always be typed.
describe("the lines on offer at the boarding stop", () => {
  const fortyFour = lineOf(4, "44");
  const park = stopOf(6, "Teststad Park");
  const three = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, stops.church.id]);
  const express = routeOf(2, fortyFour.id, [stops.station.id, stops.church.id]);
  const around = { lines: [...network.lines, fortyFour], stops: [...network.stops, park], routes: [three, express] };
  // The numbers of the quick choice on show, and the words under it.
  const quickLines = () =>
    [...document.querySelectorAll<HTMLElement>(".choice-group--lines .choice-group__option")].filter((option) => !option.hidden).map((option) => option.querySelector("input")?.value);
  const quickHint = () => document.querySelector(".choice-group--lines")?.nextElementSibling?.textContent;
  const pickStop = (label: string, text: string) => {
    const option = listOf(label).find((candidate) => candidate.textContent === text);
    if (!option) throw new Error(`No option ${text}`);
    option.click();
  };

  it("offers every line while Van names no stop the account knows", async () => {
    await open(around);
    expect(quickLines()).toEqual(["3", "44", "70a"]);
    expect(quickHint()).toBe(t("rideForm.quickHint"));

    for (const typed of ["Teststad Nieuw", "Teststad M"]) {
      type(fieldOf("Van (halte)"), typed);
      expect(quickLines()).toEqual(["3", "44", "70a"]);
    }
  });

  it("offers only the lines that stop at the stop a ride opens from, and fills nothing in", async () => {
    await open(around, `?from=${stops.market.id}`);

    expect(quickLines()).toEqual(["3"]);
    expect(quickHint()).toBe(t("rideForm.quickHint"));
    expect(fieldOf("Lijn").value).toBe("");
    expect(radio("Lijn 3").checked).toBe(false);
  });

  it("follows Van to another stop, and offers every line again once Van is empty", async () => {
    await open(around, `?from=${stops.market.id}`);

    type(fieldOf("Van (halte)"), "Teststad Station");
    expect(quickLines()).toEqual(["3", "44"]);
    type(fieldOf("Van (halte)"), "");
    expect(quickLines()).toEqual(["3", "44", "70a"]);
  });

  // Typed, a name that two stops carry is neither of them; picked, it is the
  // one that was picked (api/client.md, part 3).
  it("offers the lines of a stop picked by its id where two stops carry its name", async () => {
    const market = (n: number, municipality: string) => ({ id: playedId(30 + n), name: "Markt", municipality, version: 30 + n, deleted: false });
    const [inTeststad, inVoorbeeldgem] = [market(1, "Teststad"), market(2, "Voorbeeldgem")];
    await open({ ...around, stops: [...around.stops, inTeststad, inVoorbeeldgem], routes: [...around.routes, routeOf(3, fortyFour.id, [inVoorbeeldgem.id, stops.church.id])] });

    type(fieldOf("Van (halte)"), "markt");
    expect(quickLines()).toEqual(["3", "44", "70a"]);
    pickStop("Van (halte)", "Markt, Voorbeeldgem");
    expect(quickLines()).toEqual(["44"]);
  });

  // As the card Lijnen on the screen of the stop: a line that only rides
  // know there counts as well.
  it("counts a line that a ride took from or to the stop", async () => {
    const ride = rideOf(8, { line_id: lines.seventy.id, from_stop_id: stops.church.id, to_stop_id: stops.market.id });
    await open({ ...around, rides: [ride] }, `?from=${stops.market.id}`);

    expect(quickLines()).toEqual(["3", "70a"]);
  });

  it("says so at a stop where no line stops yet, and a line can still be typed", async () => {
    const { api, went } = await open(around, `?from=${park.id}`);
    expect(quickLines()).toEqual([]);
    expect(quickHint()).toBe(t("rideForm.noLineAtStop"));
    expect(texts("form legend")).toContain("Lijn snel kiezen");

    type(fieldOf("Lijn"), "70a");
    expect(quickLines()).toEqual(["70a"]);
    type(fieldOf("Naar (halte)"), "Teststad Markt");
    type(fieldOf("Gepland vertrek"), "742");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ line_id: lines.seventy.id, from_stop_id: park.id });
  });

  // What was picked or typed is never taken away (api/client.md, part 4).
  it("keeps a picked line on offer and picked when Van moves to a stop it does not stop at", async () => {
    const { api, went } = await open(around, `?from=${stops.station.id}`);
    choose("Lijn 44");
    type(fieldOf("Van (halte)"), "Teststad Markt");

    expect(quickLines()).toEqual(["3", "44"]);
    expect(radio("Lijn 44").checked).toBe(true);
    expect(fieldOf("Lijn").value).toBe("44");
    type(fieldOf("Naar (halte)"), "Voorbeeldgem Kerk");
    type(fieldOf("Gepland vertrek"), "742");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ line_id: fortyFour.id, from_stop_id: stops.market.id });
  });

  // The quick choice offers numbers: bus or tram is asked as ever, and the
  // form answers nothing by itself.
  it("offers a number that a bus and a tram carry where one of them stops, and asks bus or tram as ever", async () => {
    const tram3 = lineOf(5, "3", "tram");
    await open({ ...around, lines: [...around.lines, tram3], routes: [routeOf(4, tram3.id, [park.id, stops.church.id])] }, `?from=${park.id}`);

    expect(quickLines()).toEqual(["3"]);
    choose("Lijn 3");
    expect(texts("form legend")).toContain("Soort voertuig");
    expect(radio("Bus").checked).toBe(true);
  });

  it("offers the lines at Van of a ride that is changed, and where a return starts", async () => {
    const out = rideOf(8, { line_id: lines.three.id, from_stop_id: stops.station.id, to_stop_id: stops.market.id });
    await edit({ ...around, rides: [out] }, `?id=${out.id}`);
    expect(quickLines()).toEqual(["3", "44"]);
    expect(radio("Lijn 3").checked).toBe(true);

    document.body.replaceChildren();
    await open({ ...around, rides: [out] }, `?return=${out.id}`);
    expect(fieldOf("Van (halte)").value).toBe("Teststad Markt");
    expect(quickLines()).toEqual(["3"]);
  });

  // A next try reads what changed on the server first: a route that another
  // device made meanwhile counts from then on.
  it("offers the lines of a route that another device made while a try failed", async () => {
    const { api } = await open(around, `?from=${park.id}`);
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Naar (halte)"), "Teststad Markt");
    type(fieldOf("Gepland vertrek"), "742");
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));
    expect(quickLines()).toEqual(["3"]);

    api.state.routes.push(routeOf(5, fortyFour.id, [park.id, stops.church.id], { version: 500 }));
    submit();
    await vi.waitFor(() => expect(rideWrites(api)).toHaveLength(2));
    await vi.waitFor(() => expect(named("Rit bewaren").hasAttribute("disabled")).toBe(false));

    expect(quickLines()).toEqual(["3", "44"]);
  });
});

describe("what the form fills in by itself", () => {
  it("works out the travel time from departure and arrival, with the delays", async () => {
    await open();
    expect(hints()).toContain("De reistijd rekent zichzelf uit zodra je vertrek en aankomst invult.");

    fill();
    expect(hints()).toContain("Reistijd: 9 min.");

    type(fieldOf("Vertraging bij vertrek in minuten (optioneel)"), "0");
    type(fieldOf("Vertraging bij aankomst in minuten (optioneel)"), "+66");
    expect(hints()).toContain("Reistijd: 1 u 15 min.");
  });

  // A ride does not arrive before it leaves. The artefact made such a ride
  // last until the next day, 23 h 58 min for two minutes; the form gives no
  // travel time and says to look at the times and the delays. One minute is
  // the rounding of the delays: the same minute.
  it("gives no travel time when the delays put the arrival before the departure", async () => {
    await open();
    fill();
    type(fieldOf("Gepland vertrek"), "7:51");
    type(fieldOf("Vertraging bij vertrek in minuten (optioneel)"), "+2");
    type(fieldOf("Vertraging bij aankomst in minuten (optioneel)"), "0");
    expect(hints()).toContain("Met deze vertragingen kom je aan vóór je vertrekt: kijk de uren en de vertragingen na.");
    expect(hints().join(" ")).not.toContain("Reistijd");

    type(fieldOf("Vertraging bij aankomst in minuten (optioneel)"), "+1");
    expect(hints()).toContain("Reistijd: 0 min.");
  });

  it("fills in the time of now", async () => {
    await open();
    named("nu", fieldOf("Gepland vertrek").parentElement ?? document).click();

    expect(fieldOf("Gepland vertrek").value).toBe("08:15");
  });

  // A new ride starts on time at both ends: an empty field where everyone
  // has to type 0 confused more than it helped. So a ride whose delays nobody
  // touched counts as on time in the punctuality.
  it("starts a new ride on time at both ends, and steps a delay a minute at a time", async () => {
    await open();
    const delay = fieldOf("Vertraging bij vertrek in minuten (optioneel)");
    const beside = delay.parentElement ?? document;

    expect(delay.value).toBe("0");
    expect(fieldOf("Vertraging bij aankomst in minuten (optioneel)").value).toBe("0");
    expect([...beside.querySelectorAll("button")].map((step) => step.getAttribute("aria-label") ?? step.textContent)).toEqual([
      "Een minuut minder",
      "Een minuut meer",
    ]);
    named("Een minuut meer", beside).click();
    expect(delay.value).toBe("+1");
    named("Een minuut minder", beside).click();
    expect(delay.value).toBe("0");
    named("Een minuut minder", beside).click();
    expect(delay.value).toBe("-1");
  });

  // A return is a new ride: it takes the stops the other way round, not the
  // delays of the way there.
  it("starts a return on time too", async () => {
    const out = rideOf(7, { service_date: "2026-12-18", departure_delay_min: 4, arrival_delay_min: 6 });
    await open({ rides: [out] }, `?return=${out.id}`);

    expect(fieldOf("Vertraging bij vertrek in minuten (optioneel)").value).toBe("0");
    expect(fieldOf("Vertraging bij aankomst in minuten (optioneel)").value).toBe("0");
  });

  // Emptied, a delay is unknown again, and counts for nothing.
  it("sends an emptied delay as unknown", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Vertraging bij vertrek in minuten (optioneel)"), "");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ departure_delay_min: null, arrival_delay_min: 0 });
  });

  // The form says what +3 and -2 mean with the placeholder of the field
  // alone: no paragraph under the delays.
  it("explains the delays with no paragraph of their own", async () => {
    await open();

    expect(document.querySelector("form")?.textContent).not.toContain("te laat");
    expect(document.querySelector("form")?.textContent).not.toContain("onbekend");
  });

  it("takes the distance typed before between the same stops, unless this ride is a detour", async () => {
    const { api, went } = await open({ rides: [rideOf(1, { distance_m: 2100, from_stop_id: stops.market.id, to_stop_id: stops.station.id })] });
    fill();
    type(fieldOf("Gepland vertrek"), "9:00");

    expect(fieldOf("Afstand in km (optioneel)").value).toBe("2,1");
    expect(hints()).toContain("Eerder ingevuld op dit traject.");

    fieldOf("Omleiding of extra route").click();
    expect(fieldOf("Afstand in km (optioneel)").value).toBe("");

    fieldOf("Omleiding of extra route").click();
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ distance_m: 2100 });
  });

  // Logging a ride for a day in the past: what came after it was not typed
  // "before", so it is no source.
  it("does not take the distance of a ride that came after this one", async () => {
    await open({ rides: [rideOf(1, { service_date: "2026-12-20", distance_m: 2100 })] });
    type(fieldOf("Datum"), "19/12/2026");
    fill();
    expect(fieldOf("Afstand in km (optioneel)").value).toBe("");

    type(fieldOf("Datum"), "21/12/2026");
    expect(fieldOf("Afstand in km (optioneel)").value).toBe("2,1");

    // The same day, before that ride left.
    type(fieldOf("Datum"), "20/12/2026");
    type(fieldOf("Gepland vertrek"), "7:00");
    expect(fieldOf("Afstand in km (optioneel)").value).toBe("");
  });

  // A detour goes another way than the route: its arrival is not the
  // departure plus the durations of the route.
  it("fills in no arrival from the route for a detour, and takes back one it filled in", async () => {
    const [stop_a_id, stop_b_id] = stopPair(stops.station.id, stops.market.id);
    const route = { id: playedId(60), line_id: lines.three.id, stop_ids: [stops.station.id, stops.market.id], version: 60, deleted: false };
    await open({ routes: [route], segments: [{ stop_a_id, stop_b_id, distance_m: 1500, duration_s: 420, version: 61, deleted: false }] });
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Teststad Station");
    type(fieldOf("Naar (halte)"), "Teststad Markt");
    type(fieldOf("Gepland vertrek"), "7:42");
    expect(fieldOf("Geplande aankomst").value).toBe("07:49");

    fieldOf("Omleiding of extra route").click();
    expect(fieldOf("Geplande aankomst").value).toBe("");
    expect(fieldOf("Afstand in km (optioneel)").value).toBe("");
    expect(hints().join(" ")).not.toContain("Aankomst ingevuld");

    // An arrival that was typed stays, detour or not.
    type(fieldOf("Geplande aankomst"), "8:05");
    fieldOf("Omleiding of extra route").click();
    expect(fieldOf("Geplande aankomst").value).toBe("08:05");
  });

  it("never replaces a distance that was typed", async () => {
    await open({ rides: [rideOf(1)] });
    type(fieldOf("Afstand in km (optioneel)"), "3");
    fill();

    expect(fieldOf("Afstand in km (optioneel)").value).toBe("3");
  });

  it("adds up the segments of the route of the line, for the distance and the arrival", async () => {
    const segment = (a: string, b: string, distance_m: number, duration_s: number, version: number) => {
      const [stop_a_id, stop_b_id] = stopPair(a, b);
      return { stop_a_id, stop_b_id, distance_m, duration_s, version, deleted: false };
    };
    const route = { id: playedId(60), line_id: lines.three.id, stop_ids: [stops.station.id, stops.church.id, stops.market.id], version: 60, deleted: false };
    const { api, went } = await open({
      routes: [route],
      segments: [segment(stops.station.id, stops.church.id, 1500, 240, 61), segment(stops.church.id, stops.market.id, 900, 150, 62)],
    });
    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Teststad Station");
    type(fieldOf("Naar (halte)"), "Teststad Markt");
    type(fieldOf("Gepland vertrek"), "7:42");

    expect(fieldOf("Afstand in km (optioneel)").value).toBe("2,4");
    expect(fieldOf("Geplande aankomst").value).toBe("07:49");
    expect(hints()).toContain("Uit je route van lijn 3: 2 stukjes opgeteld.");
    expect(hints().join(" ")).toContain("Aankomst ingevuld uit je route van lijn 3 (7 min).");

    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ distance_m: 2400, planned_arrival: "07:49", route_id: route.id });
  });

  // One route per direction, and the way back runs through a one-way street:
  // the route that runs the way of the ride is the one it took (a report on
  // staging in step 3.9; Beslissingen 2026-12-26).
  describe("with a route each way, where the way back runs along other stops", () => {
    const bridge = stopOf(4, "Teststad Brug");
    const there = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, stops.church.id]);
    const back = routeOf(2, lines.three.id, [stops.church.id, bridge.id, stops.station.id]);
    const segments = [
      segmentOf(stops.station.id, stops.market.id, 800, 120, 61),
      segmentOf(stops.market.id, stops.church.id, 1200, 180, 62),
      segmentOf(stops.church.id, bridge.id, 700, 90, 63),
      segmentOf(bridge.id, stops.station.id, 900, 150, 64),
    ];
    const both = { stops: [...network.stops, bridge], routes: [there, back], segments };

    it("fills in the arrival and the distance from the route there, and sends that route", async () => {
      const { api, went } = await open(both);
      type(fieldOf("Lijn"), "3");
      type(fieldOf("Van (halte)"), "Teststad Station");
      type(fieldOf("Naar (halte)"), "Voorbeeldgem Kerk");
      type(fieldOf("Gepland vertrek"), "7:42");

      expect(fieldOf("Afstand in km (optioneel)").value).toBe("2");
      expect(fieldOf("Geplande aankomst").value).toBe("07:47");
      expect(hints()).toContain("Uit je route van lijn 3: 2 stukjes opgeteld.");
      expect(hints().join(" ")).toContain("Aankomst ingevuld uit je route van lijn 3 (5 min).");

      submit();
      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(rideWrites(api)[0]?.body).toMatchObject({ distance_m: 2000, planned_arrival: "07:47", route_id: there.id });
    });

    it("fills in the arrival and the distance from the route back, and sends that route", async () => {
      const { api, went } = await open(both);
      type(fieldOf("Lijn"), "3");
      type(fieldOf("Van (halte)"), "Voorbeeldgem Kerk");
      type(fieldOf("Naar (halte)"), "Teststad Station");
      type(fieldOf("Gepland vertrek"), "7:42");

      expect(fieldOf("Afstand in km (optioneel)").value).toBe("1,6");
      expect(fieldOf("Geplande aankomst").value).toBe("07:46");
      expect(hints().join(" ")).toContain("Aankomst ingevuld uit je route van lijn 3 (4 min).");

      submit();
      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(rideWrites(api)[0]?.body).toMatchObject({ distance_m: 1600, planned_arrival: "07:46", route_id: back.id });
    });

    // A ride kept while the form filled in nothing, opened again to finish it.
    it("fills in a ride that is changed, from the route that runs its way", async () => {
      const kept = rideOf(1, { from_stop_id: stops.church.id, to_stop_id: stops.station.id, planned_arrival: null, distance_m: null });
      await edit({ ...both, rides: [kept] }, `?id=${kept.id}`);
      const departure = fieldOf("Gepland vertrek");
      departure.value = "7:42";
      departure.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));

      expect(fieldOf("Afstand in km (optioneel)").value).toBe("1,6");
      expect(fieldOf("Geplande aankomst").value).toBe("07:46");
    });

    it("fills in the way back of a ride from its route back", async () => {
      const ride = rideOf(1, { from_stop_id: stops.station.id, to_stop_id: stops.church.id, distance_m: 2000, route_id: there.id });
      await open({ ...both, rides: [ride] }, `?return=${ride.id}`);
      type(fieldOf("Gepland vertrek"), "17:10");

      expect(fieldOf("Afstand in km (optioneel)").value).toBe("1,6");
      expect(fieldOf("Geplande aankomst").value).toBe("17:14");
    });
  });

  describe("what it says when the routes give nothing", () => {
    const bridge = stopOf(4, "Teststad Brug");
    const viaMarket = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, stops.church.id]);
    const viaBridge = routeOf(2, lines.three.id, [stops.station.id, bridge.id, stops.church.id]);
    const ride = () => {
      type(fieldOf("Lijn"), "3");
      type(fieldOf("Van (halte)"), "Teststad Station");
      type(fieldOf("Naar (halte)"), "Voorbeeldgem Kerk");
      type(fieldOf("Gepland vertrek"), "7:42");
    };

    it("says that two routes of the line run the way of the ride along different stops, and sends no route", async () => {
      const segments = [
        segmentOf(stops.station.id, stops.market.id, 800, 120, 61),
        segmentOf(stops.market.id, stops.church.id, 1200, 180, 62),
        segmentOf(stops.station.id, bridge.id, 700, 90, 63),
        segmentOf(bridge.id, stops.church.id, 900, 150, 64),
      ];
      const { api, went } = await open({ stops: [...network.stops, bridge], routes: [viaMarket, viaBridge], segments });
      ride();
      const doubt = "Je routes van lijn 3 rijden anders tussen deze haltes: Turfer weet niet welke je nam en vult daaruit niets in.";

      expect(fieldOf("Afstand in km (optioneel)").value).toBe("");
      expect(fieldOf("Geplande aankomst").value).toBe("");
      expect(hints().filter((said) => said === doubt)).toHaveLength(1);

      // Said once, and kept: what is typed leaves it true.
      type(fieldOf("Geplande aankomst"), "7:50");
      expect(hints().filter((said) => said === doubt)).toHaveLength(1);
      type(fieldOf("Afstand in km (optioneel)"), "2,2");
      expect(hints().filter((said) => said === doubt)).toHaveLength(1);
      // A detour takes no route.
      fieldOf("Omleiding of extra route").click();
      expect(hints()).not.toContain(doubt);
      fieldOf("Omleiding of extra route").click();
      expect(hints()).toContain(doubt);
      type(fieldOf("Afstand in km (optioneel)"), "");

      submit();
      await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
      expect(rideWrites(api)[0]?.body).toMatchObject({ distance_m: null, planned_arrival: "07:50", route_id: null });
    });

    it("names the segment of the route that misses a distance or a time", async () => {
      await open({
        routes: [viaMarket],
        segments: [segmentOf(stops.station.id, stops.market.id, 800, null, 61), segmentOf(stops.market.id, stops.church.id, null, 180, 62)],
      });
      ride();

      expect(fieldOf("Afstand in km (optioneel)").value).toBe("");
      expect(fieldOf("Geplande aankomst").value).toBe("");
      expect(hints()).toContain("Je route van lijn 3 kent de afstand tussen Teststad Markt en Voorbeeldgem Kerk nog niet.");
      expect(hints()).toContain("Je route van lijn 3 kent de rittijd tussen Teststad Station en Teststad Markt nog niet.");
    });

    it("counts the segments between the stops of the ride that miss one, and names the first on the way", async () => {
      const longer = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, stops.church.id, bridge.id]);
      await open({ stops: [...network.stops, bridge], routes: [longer], segments: [] });
      ride();

      expect(hints()).toContain("Tussen deze haltes kent je route van lijn 3 de afstand van 2 stukjes nog niet, het eerste tussen Teststad Station en Teststad Markt.");
      expect(hints()).toContain("Tussen deze haltes kent je route van lijn 3 de rittijd van 2 stukjes nog niet, het eerste tussen Teststad Station en Teststad Markt.");
    });

    it("says nothing of the routes when no route of the line has both stops", async () => {
      await open({ routes: [routeOf(1, lines.three.id, [stops.station.id, stops.market.id])], segments: [] });
      ride();

      expect(hints().join(" ")).not.toMatch(/route/);
    });

    it("takes the distance typed before on the same stops, and still says why there is no arrival", async () => {
      const earlier = rideOf(1, { service_date: "2026-12-20", from_stop_id: stops.station.id, to_stop_id: stops.church.id, distance_m: 2300 });
      await open({ rides: [earlier], routes: [viaMarket], segments: [] });
      ride();

      expect(fieldOf("Afstand in km (optioneel)").value).toBe("2,3");
      expect(hints()).toContain("Eerder ingevuld op dit traject.");
      expect(hints().join(" ")).not.toContain("de afstand van");
      expect(hints()).toContain("Tussen deze haltes kent je route van lijn 3 de rittijd van 2 stukjes nog niet, het eerste tussen Teststad Station en Teststad Markt.");
    });

    it("says nothing of the routes for a detour, nor once an arrival is typed", async () => {
      await open({ routes: [viaMarket], segments: [] });
      ride();
      fieldOf("Omleiding of extra route").click();

      expect(hints().join(" ")).not.toContain("Je route");

      fieldOf("Omleiding of extra route").click();
      expect(hints().join(" ")).toContain("de rittijd van");
      type(fieldOf("Geplande aankomst"), "7:50");
      type(fieldOf("Van (halte)"), "Teststad Station");
      expect(hints().join(" ")).not.toContain("de rittijd van");
    });
  });

  // As in the prototype: the arrival follows each key of the departure, and
  // does not wait for the field to be left.
  describe("while the departure is typed", () => {
    const route = routeOf(1, lines.three.id, [stops.station.id, stops.market.id]);
    const segments = [segmentOf(stops.station.id, stops.market.id, 1500, 420, 61)];
    // A key, without leaving the field: an input event, no change.
    const key = (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    };
    const trip = () => {
      type(fieldOf("Lijn"), "3");
      type(fieldOf("Van (halte)"), "Teststad Station");
      type(fieldOf("Naar (halte)"), "Teststad Markt");
    };

    it("fills in the arrival before the field is left, and follows each key", async () => {
      await open({ routes: [route], segments });
      trip();
      const departure = fieldOf("Gepland vertrek");

      key(departure, "742");
      expect(departure.value).toBe("7:42");
      expect(fieldOf("Geplande aankomst").value).toBe("07:49");
      expect(hints().join(" ")).toContain("Aankomst ingevuld uit je route van lijn 3 (7 min).");

      key(departure, "7:4");
      expect(fieldOf("Geplande aankomst").value).toBe("");
      key(departure, "7:45");
      expect(fieldOf("Geplande aankomst").value).toBe("07:52");
    });

    it("says no more where the arrival came from once it is filled in with now", async () => {
      await open({ routes: [route], segments });
      trip();
      key(fieldOf("Gepland vertrek"), "742");
      expect(hints().join(" ")).toContain("Aankomst ingevuld uit je route");

      named("nu", fieldOf("Geplande aankomst").closest(".field") ?? document).click();
      expect(fieldOf("Geplande aankomst").value).toBe("08:15");
      expect(hints().join(" ")).not.toContain("Aankomst ingevuld uit je route");
      key(fieldOf("Gepland vertrek"), "7:45");
      expect(fieldOf("Geplande aankomst").value).toBe("08:15");
    });

    it("never replaces an arrival that was typed", async () => {
      await open({ routes: [route], segments });
      trip();
      type(fieldOf("Geplande aankomst"), "8:05");

      key(fieldOf("Gepland vertrek"), "742");
      expect(fieldOf("Geplande aankomst").value).toBe("08:05");
    });

    it("takes the distance only from a ride before the departure as it is typed", async () => {
      const later = rideOf(1, { planned_departure: "08:00", distance_m: 2300 });
      await open({ rides: [later] });
      trip();
      const departure = fieldOf("Gepland vertrek");

      key(departure, "742");
      expect(fieldOf("Afstand in km (optioneel)").value).toBe("");
      key(departure, "8:15");
      expect(fieldOf("Afstand in km (optioneel)").value).toBe("2,3");
    });
  });
});

// A line or a stop this form made on a try that failed, wiped since under
// the routes (step 3.9): the next try makes new ones, each with an id of its
// own. The old ids would meet their tombstones, a conflict on every try.
describe("a line or a stop that an earlier try made and that is wiped since", () => {
  it("is made again with a new id on the next try", async () => {
    const { api, went } = await open();
    type(fieldOf("Lijn"), "44");
    type(fieldOf("Van (halte)"), "Teststad Station");
    type(fieldOf("Naar (halte)"), "Teststad Nieuwbouw");
    type(fieldOf("Gepland vertrek"), "742");
    api.hooks.before = (request) => (request.url.startsWith("/v1/rides/") ? { status: 400, body: { code: "validation_failed" } } : undefined);
    submit();
    // What the try made is kept, and the form says so (api/client.md, rule 7).
    await vi.waitFor(() => expect(formError()).toBe("De rit is niet bewaard: Turfer nam ze niet aan. Wat je invulde, blijft staan. Wel bewaard: lijn 44 en halte Teststad Nieuwbouw."));
    delete api.hooks.before;
    const line = api.state.lines.find((each) => each.public_number === "44")!;
    const stop = api.state.stops.find((each) => each.name === "Teststad Nieuwbouw")!;
    Object.assign(line, { deleted: true, version: 950 });
    Object.assign(stop, { deleted: true, version: 951 });

    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    const writes = api.writes();
    expect(new Set(writes.filter((write) => write.startsWith("PUT /v1/lines/")))).toHaveProperty("size", 2);
    expect(new Set(writes.filter((write) => write.startsWith("PUT /v1/stops/")))).toHaveProperty("size", 2);
    const sent = rideWrites(api).at(-1)?.body as { line_id: string; to_stop_id: string };
    expect([sent.line_id === line.id, sent.to_stop_id === stop.id]).toEqual([false, false]);
  });
});

describe("a ride that cannot be kept", () => {
  it("is not sent while a field is missing or wrong, and each field says what", async () => {
    const { api } = await open();
    type(fieldOf("Datum"), "morgen");
    type(fieldOf("Gepland vertrek"), "25:00");
    type(fieldOf("Vertraging bij aankomst in minuten (optioneel)"), "laat");
    type(fieldOf("Afstand in km (optioneel)"), "veel");
    submit();

    expect(errorOf("Datum")).toBe("Vul een datum in, zoals 21/12/2026.");
    expect(errorOf("Lijn")).toBe("Vul een lijn in.");
    expect(errorOf("Van (halte)")).toBe("Vul de halte in waar je opstapte.");
    expect(errorOf("Naar (halte)")).toBe("Vul de halte in waar je uitstapte.");
    expect(errorOf("Gepland vertrek")).toBe("Vul een uur in, zoals 07:42.");
    expect(errorOf("Vertraging bij aankomst in minuten (optioneel)")).toBe("Vul een aantal minuten in, zoals +3, -2 of 0.");
    expect(errorOf("Afstand in km (optioneel)")).toBe("Vul een afstand in, zoals 6,5.");
    expect(formError()).toBe("Kijk de velden na.");
    expect(document.activeElement).toBe(fieldOf("Datum"));
    expect(api.writes()).toEqual([]);

    // Once it is right, what was said goes away.
    fill();
    type(fieldOf("Datum"), "21/12/2026");
    type(fieldOf("Vertraging bij aankomst in minuten (optioneel)"), "");
    type(fieldOf("Afstand in km (optioneel)"), "");
    submit();
    expect(errorOf("Lijn")).toBe("");
    expect(formError()).toBe("");
  });

  it("needs two different stops", async () => {
    const { api } = await open();
    fill();
    type(fieldOf("Naar (halte)"), "teststad station");
    submit();

    expect(errorOf("Naar (halte)")).toBe("Kies een andere halte dan die waar je opstapte.");
    expect(api.writes()).toEqual([]);
  });

  it("explains a day before 1 December 2026 in a window, and sends nothing", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Datum"), "30/11/2026");
    submit();

    await vi.waitFor(() => expect(dialog()?.open).toBe(true));
    expect(dialog()?.querySelector("h2")?.textContent).toBe("Te vroeg");
    expect(dialog()?.querySelector("p")?.textContent).toBe("Turfer telt ritten vanaf 1 december 2026. Kies die dag of een latere.");
    expect(api.writes()).toEqual([]);
    expect(went).toEqual([]);

    named("Begrepen", dialog() ?? document).click();
    expect(dialog()).toBeNull();
    expect(fieldOf("Lijn").value).toBe("3");
  });

  // A form that stays open past midnight takes the new day: today is read at
  // the click, not when the form opened.
  it("takes a ride of the day that began while the form was open", async () => {
    const api = playedApi({ today: "2026-12-22", ...network });
    const { app, went } = appAround(api, { day: "2026-12-21" });
    await showNewRide(app, still);
    app.today = () => "2026-12-22";
    fill();
    type(fieldOf("Datum"), "22/12/2026");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(dialog()).toBeNull();
    expect(api.state.rides).toMatchObject([{ service_date: "2026-12-22" }]);
  });

  it("offers the day that began while the form was open in its calendar", async () => {
    const api = playedApi({ today: "2026-12-22", ...network });
    const { app } = appAround(api, { day: "2026-12-21" });
    await showNewRide(app, still);
    app.today = () => "2026-12-22";
    named("Kalender openen").click();

    const day = [...document.querySelectorAll<HTMLButtonElement>(".month-grid__day")].find((candidate) => candidate.textContent === "22");
    expect(day?.disabled).toBe(false);
    day?.click();
    expect(fieldOf("Datum").value).toBe("22/12/2026");
  });

  // A return is a new ride: it does not start on a pass that was wiped
  // since the way there, as a ride that is changed keeps its own.
  it("starts a return on a single ticket when the pass of the way there was wiped since", async () => {
    const pass = { id: playedId(40), kind: "own" as const, name: "Winterpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2027-02-28", minimum_rides: 10, version: 30, deleted: true };
    const out = rideOf(5, { service_date: "2026-12-18", wallet_item_id: pass.id });
    const { api, went } = await open({ rides: [out], wallet: [pass] }, `?return=${out.id}`);

    expect(radio("Los ticket").checked).toBe(true);
    expect(document.querySelector("form")?.textContent).not.toContain("Winterpas");
    type(fieldOf("Gepland vertrek"), "17:05");
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ wallet_item_id: null });
  });

  it("starts a return on the pass of the way there while that pass is there", async () => {
    const pass = { id: playedId(40), kind: "own" as const, name: "Winterpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2027-02-28", minimum_rides: 10, version: 30, deleted: false };
    const out = rideOf(5, { service_date: "2026-12-18", wallet_item_id: pass.id });
    await open({ rides: [out], wallet: [pass] }, `?return=${out.id}`);

    expect(radio("Winterpas").checked).toBe(true);
  });

  // The server answered, and refused: the connection is not what failed.
  it("says that the ride was refused, not that the connection failed, for a code it has no words of its own for", async () => {
    const { api, went } = await open();
    api.hooks.before = (request) => (request.method === "PUT" ? { status: 409, body: { code: "in_use" } } : undefined);
    fill();
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.refused")));
    expect(formError()).not.toContain("verbinding");
    expect(went).toEqual([]);
  });

  it("explains a day after today in a window, and sends nothing", async () => {
    const { api } = await open();
    fill();
    type(fieldOf("Datum"), "22/12/2026");
    submit();

    await vi.waitFor(() => expect(dialog()?.open).toBe(true));
    expect(dialog()?.querySelector("h2")?.textContent).toBe("Nog niet gereden");
    expect(api.writes()).toEqual([]);
  });

  it.each([
    ["a departure time that another ride of the day has", {}, "Dit vertrekuur heb je al"],
    ["a day that is full", { settings: { rides_per_day: 1 } }, "Deze dag is vol"],
  ])("explains %s in a window, and keeps the form as it is", async (_name, options, title) => {
    const { api, went } = await open({ rides: [rideOf(1, { distance_m: null })], ...options });
    fill();
    if ("settings" in options) type(fieldOf("Gepland vertrek"), "7:43");
    submit();

    await vi.waitFor(() => expect(dialog()?.open).toBe(true));
    expect(dialog()?.querySelector("h2")?.textContent).toBe(title);
    expect(api.state.rides).toHaveLength(1);
    expect(went).toEqual([]);
    expect(toast()).toBeNull();
    expect(fieldOf("Van (halte)").value).toBe("Teststad Station");
    expect(named("Rit bewaren").hasAttribute("disabled")).toBe(false);
  });

  // No answer says nothing about the ride: the server may have kept it and
  // lost its answer on the way. The form says what it knows, and no more.
  it("says that it does not know whether the ride is kept when no answer comes, and keeps what was filled in", async () => {
    const { api, went } = await open();
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    fill();
    type(fieldOf("Notitie (optioneel)"), "Druk");
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));
    expect(formError()).toContain("Het is niet zeker of de rit bewaard is");
    expect(formError()).not.toContain("niet bewaard.");
    expect(went).toEqual([]);
    expect(fieldOf("Lijn").value).toBe("3");
    expect(fieldOf("Notitie (optioneel)").value).toBe("Druk");
    expect(named("Rit bewaren").hasAttribute("disabled")).toBe(false);

    // The second try is the same ride: the same id, not a second one.
    delete api.hooks.before;
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(formError()).toBe("");
    expect(rideWrites(api).map((call) => call.url)).toEqual([`/v1/rides/${playedId(901)}`, `/v1/rides/${playedId(901)}`]);
    expect(api.state.rides).toHaveLength(1);
  });

  // The server made the line and the stop, but its answers got lost. The
  // second try sends the same ids, so it finds them made: no second line, and
  // no stop refused because its name is taken. That holds also when the
  // second try cannot read first what the server has.
  it("makes a new line and a new stop once, however often it has to try", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Lijn"), "44");
    type(fieldOf("Naar (halte)"), "Teststad Park");
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    api.hooks.after = (request) => (request.method === "PUT" && request.url.startsWith("/v1/lines/") ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));

    api.hooks.after = (request) => (request.method === "PUT" && request.url.startsWith("/v1/stops/") ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(api.writes()).toHaveLength(3));
    await vi.waitFor(() => expect(formError()).toBe(`${t("rideForm.error.notSaved")} Wel bewaard: lijn 44.`));

    delete api.hooks.after;
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));

    expect(api.writes()).toEqual([
      `PUT /v1/lines/${playedId(901)}`,
      `PUT /v1/lines/${playedId(901)}`,
      `PUT /v1/stops/${playedId(902)}`,
      `PUT /v1/stops/${playedId(902)}`,
      `PUT /v1/rides/${playedId(903)}`,
    ]);
    expect(api.state.lines.filter((line) => line.public_number === "44")).toHaveLength(1);
    expect(api.state.stops.filter((stop) => stop.name === "Teststad Park")).toHaveLength(1);
    expect(api.state.rides).toMatchObject([{ line_id: playedId(901), to_stop_id: playedId(902) }]);
  });

  // What was filled in is not thrown away for a sign-in screen: the form
  // says it, and the next screen asks who is there.
  it("says that the session is gone and keeps the form; the next screen offers to sign in", async () => {
    const { api, app, went } = await open();
    fill();
    api.state.signedIn = false;
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.signedOut")));
    expect(went).toEqual([]);
    expect(fieldOf("Lijn").value).toBe("3");

    await showNewRide(app, still);
    expect(named("Aanmelden met Google")).toBeTruthy();
  });

  // Beside the sentence above the buttons, a message that stays offers to
  // sign in again (Beslissingen 2026-12-27, choice 8). The form stays until
  // it is clicked, so that what is typed can still be copied first.
  it("offers to sign in again in a message that stays, and keeps the form until it is clicked", async () => {
    const { api } = await open();
    fill();
    api.state.signedIn = false;
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.signedOut")));
    const message = document.querySelector<HTMLElement>(".toast[role=alert]");
    expect(message?.textContent).toContain(t("signIn.formStays"));
    expect(fieldOf("Lijn").value).toBe("3");

    named("Opnieuw aanmelden", message ?? undefined).click();
    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("offers to sign in when the form cannot load because the session is gone", async () => {
    const api = playedApi({ today, ...network });
    const { app } = appAround(api);
    await showNewRide(app, still);
    api.state.signedIn = false;

    await showNewRide(app, still);

    expect(named("Aanmelden met Google")).toBeTruthy();
    // No ride form; sign-in has one of its own, to register with Google.
    expect(document.querySelector('form[aria-label="Nieuwe rit"]')).toBeNull();
  });

  // The server made the line as a bus and its answer got lost; then the
  // visitor says it is a tram. That is another line: it gets an id of its
  // own, instead of a write the server refuses for ever.
  it("makes another line when bus or tram changes between two tries", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Lijn"), "44");
    api.hooks.after = (request) => (request.method === "PUT" && request.url.startsWith("/v1/lines/") ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));

    delete api.hooks.after;
    choose("Tram");
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));

    expect(api.writes()).toEqual([`PUT /v1/lines/${playedId(901)}`, `PUT /v1/lines/${playedId(902)}`, `PUT /v1/rides/${playedId(903)}`]);
    expect(api.state.lines.filter((known) => known.public_number === "44").map((known) => known.mode)).toEqual(["bus", "tram"]);
    expect(api.state.rides).toMatchObject([{ line_id: playedId(902) }]);
  });

  it("says so too when the server answers with a fault", async () => {
    const { api, went } = await open();
    api.hooks.before = (request) => (request.method === "PUT" ? { status: 500, body: { code: "internal_error" } } : undefined);
    fill();
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));
    expect(went).toEqual([]);
  });

  // A line or a stop that could not be made is no doubt about the ride: it
  // was never sent.
  it("says plainly that the ride is not kept when a new stop got no answer", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Naar (halte)"), "Teststad Park");
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));
    expect(formError()).toContain("De rit is niet bewaard.");
    expect(rideWrites(api)).toEqual([]);
    expect(went).toEqual([]);
  });

  // The server kept the ride and its answer got lost. The next try reads
  // first and finds the ride: what is corrected since goes on the version of
  // that write. Sent on version 0 again, the server refused it for ever as
  // changed on another device, for a ride no other device knows.
  it("builds the next try on a new ride whose answer got lost, also when a field is corrected since", async () => {
    const { api, went } = await open();
    fill();
    api.hooks.after = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));
    const written = api.state.rides[0]?.version;
    expect(written).toBeGreaterThan(0);

    delete api.hooks.after;
    type(fieldOf("Notitie (optioneel)"), "Druk");
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));

    expect(rideWrites(api).map((call) => (call.body as { base_version: number }).base_version)).toEqual([0, written]);
    expect(api.state.rides).toMatchObject([{ id: playedId(901), note: "Druk" }]);
  });

  // The id of a new ride is the form's own only until its first write came
  // through: from then on another device reads the ride with its changes,
  // and may change it before this form tries again. So a new ride too is the
  // form's own write only while it holds what was sent; else the conflict
  // stays one, and what the other device wrote stays.
  it("keeps a conflict for a new ride that another device changed after its answer got lost", async () => {
    const { api, went } = await open();
    fill();
    api.hooks.after = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));

    delete api.hooks.after;
    const other = api.state.rides[0];
    if (other) Object.assign(other, { note: "Elders gewijzigd", version: 500 });
    type(fieldOf("Notitie (optioneel)"), "Druk");
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.conflict")));

    expect(rideWrites(api).map((call) => (call.body as { base_version: number }).base_version)).toEqual([0, 0]);
    expect(api.state.rides).toMatchObject([{ note: "Elders gewijzigd", version: 500 }]);
    expect(went).toEqual([]);
  });

  // Without a read nothing says whether the ride came through: that try
  // sends nothing, and the form still does not know.
  it("sends nothing after a ride without an answer while it cannot read, and says it still does not know", async () => {
    const { api, went } = await open();
    fill();
    api.hooks.after = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));

    delete api.hooks.after;
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? "offline" : undefined);
    type(fieldOf("Notitie (optioneel)"), "Druk");
    submit();
    await vi.waitFor(() => expect(api.calls.filter((call) => call.url.startsWith("/v1/changes"))).toHaveLength(2));
    await vi.waitFor(() => expect(named("Rit bewaren").hasAttribute("disabled")).toBe(false));

    expect(rideWrites(api)).toHaveLength(1);
    expect(formError()).toBe(t("rideForm.error.unknown"));

    // Once it can read, the corrected ride is kept on the write that came
    // through.
    delete api.hooks.before;
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.state.rides).toMatchObject([{ note: "Druk" }]);
  });

  // The read before a next try can fail for a reason of its own: the
  // session is gone, or the server runs a newer build. The form says that
  // reason, on every try (api/client.md, parts 6 and 7), and not "check your
  // connection", which never leads back to sign-in. The ride of the earlier
  // try stays not known, and nothing is sent (step 0 of 3.9b).
  it("says that the session is gone, and still not whether the ride is kept, when the read before a next try is refused", async () => {
    const { api, went } = await open();
    fill();
    api.hooks.after = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));
    delete api.hooks.after;
    api.state.signedIn = false;

    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknownSignedOut")));
    // The next try reads again, and hears the same.
    document.querySelector(".form__error")?.replaceChildren();
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknownSignedOut")));

    expect(formError()).not.toContain("verbinding");
    expect(rideWrites(api)).toHaveLength(1);
    expect(went).toEqual([]);
    // One message offers to sign in again: the second try took the place of
    // the first one's.
    expect([...document.querySelectorAll(".toast")].map((toast) => toast.textContent)).toEqual([expect.stringContaining(t("signIn.formStays"))]);
  });

  it("says that Turfer was updated when this page cannot read what the read before a next try answers", async () => {
    const api = playedApi({ today, ...network });
    const { app, went } = appAround(api);
    await showNewRide({ ...app, client: createClient(playedFetch(api), () => true) }, still);
    fill();
    api.hooks.after = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));
    delete api.hooks.after;
    api.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? { status: 200, body: { shape: "of a newer build" } } : undefined);

    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("app.outdated")));
    expect(rideWrites(api)).toHaveLength(1);
    expect(went).toEqual([]);
  });

  // A line the form never showed has a colour row the form never saw, so a
  // picked colour goes on version 0, whatever the client learnt of the row
  // since. A colour that another device gave the line meanwhile is then a
  // conflict, which the form shows, never overwritten without a word
  // (api/client.md, rule 2; step 0 of 3.9b).
  it("writes a picked colour on version 0 for a line it never showed, and keeps the colour of another device", async () => {
    const { api, went } = await open();
    type(fieldOf("Lijn"), "44");
    type(fieldOf("Van (halte)"), "Teststad Station");
    type(fieldOf("Naar (halte)"), "Teststad Markt");
    type(fieldOf("Gepland vertrek"), "742");
    choose("Rood");
    // The server makes the line, and its answer gets lost.
    api.hooks.after = (request) => (request.method === "PUT" && request.url.startsWith("/v1/lines/") ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));
    delete api.hooks.after;
    // Another device gives the new line a colour meanwhile.
    const made = api.state.lines.find((line) => line.public_number === "44");
    api.handle({ method: "PUT", url: `/v1/line-colors/${made?.id ?? ""}`, body: { color: "#15882E", base_version: 0 } });

    submit();

    await vi.waitFor(() => expect(formError()).toBe(`${t("rideForm.error.colourConflict", { line: "44" })} Wel bewaard: lijn 44.`));
    expect(api.state.lineColors.find((row) => row.line_id === made?.id)?.color).toBe("#15882E");
    expect(rideWrites(api)).toEqual([]);
    expect(went).toEqual([]);
  });

  // Someone who left the form while the ride was on its way is on another
  // screen by the time the answer comes: nothing takes them back, and no
  // message or window of the form shows there.
  it("leaves someone who went elsewhere where they are, whatever the answer", async () => {
    let onShow = true;
    const api = playedApi({ today, ...network, rides: [rideOf(1, { distance_m: null })] });
    const { app, went } = appAround(api);
    await showNewRide(app, () => onShow);
    fill();
    type(fieldOf("Gepland vertrek"), "9:00");
    submit();
    onShow = false;

    await vi.waitFor(() => expect(api.state.rides).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(went).toEqual([]);
    expect(toast()).toBeNull();

    // A refusal that comes after they left opens no window either.
    onShow = true;
    await showNewRide(app, () => onShow);
    fill();
    submit();
    onShow = false;
    await vi.waitFor(() => expect(rideWrites(api)).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(dialog()).toBeNull();
    expect(went).toEqual([]);
  });

  // Every code the form handles has its own words, and the form stays as it
  // was. An answer that does not fit the schema of a ride is a fault of the
  // server, which may have kept the ride all the same: not known.
  it.each([
    ["a ride that is gone", { status: 404, body: { code: "not_found" } }, "rideForm.error.conflict"],
    ["a line or stop that is gone", { status: 400, body: { code: "reference_not_found" } }, "rideForm.error.gone"],
    ["too many lines", { status: 409, body: { code: "line_limit_reached" } }, "rideForm.error.lineLimit"],
    ["too many stops", { status: 409, body: { code: "stop_limit_reached" } }, "rideForm.error.stopLimit"],
    ["an answer that is no ride", { status: 200, body: { id: "nonsense" } }, "rideForm.error.unknown"],
  ] as const)("says what %s means, and keeps the form", async (_name, answer, key) => {
    const { api, went } = await open();
    api.hooks.before = (request) => (request.method === "PUT" ? answer : undefined);
    fill();
    type(fieldOf("Notitie (optioneel)"), "Druk");
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t(key)));
    expect(went).toEqual([]);
    expect(fieldOf("Notitie (optioneel)").value).toBe("Druk");
    expect(named("Rit bewaren").hasAttribute("disabled")).toBe(false);
  });

  // The server made the stop, and its answer got lost; then the visitor
  // writes its name in another way. The next try reads what the server has
  // first, and finds the stop: no write the server refuses for good.
  it("finds a stop that an earlier try made, also when its name is written another way since", async () => {
    const { api, went } = await open();
    fill();
    type(fieldOf("Naar (halte)"), "Teststad Park");
    api.hooks.after = (request) => (request.method === "PUT" && request.url.startsWith("/v1/stops/") ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));

    delete api.hooks.after;
    type(fieldOf("Naar (halte)"), "teststad park");
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));

    expect(api.writes()).toEqual([`PUT /v1/stops/${playedId(901)}`, `PUT /v1/rides/${playedId(902)}`]);
    expect(api.state.stops.filter((stop) => stop.name === "Teststad Park")).toHaveLength(1);
    expect(api.state.rides).toMatchObject([{ to_stop_id: playedId(901) }]);
  });

  // What is typed while the ride is on its way is not part of it: the ride
  // is what the form held at the click.
  it("sends what the form held at the click, whatever is typed while a new stop is on its way", async () => {
    const pass = { id: playedId(40), kind: "own" as const, name: "Winterpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2027-02-28", minimum_rides: 10, version: 30, deleted: false };
    const { api, went } = await open({ wallet: [pass] });
    fill();
    type(fieldOf("Naar (halte)"), "Teststad Park");
    type(fieldOf("Voertuignummer (optioneel)"), "5512");
    type(fieldOf("Notitie (optioneel)"), "Druk");
    choose("Donkerblauw");
    const { promise, resolve } = Promise.withResolvers<void>();
    let onItsWay = false;
    api.hooks.wait = (request) => {
      if (!request.url.startsWith("/v1/stops/")) return undefined;
      onItsWay = true;
      return promise;
    };
    submit();
    await vi.waitFor(() => expect(onItsWay).toBe(true));

    type(fieldOf("Voertuignummer (optioneel)"), "9999");
    type(fieldOf("Notitie (optioneel)"), "Anders");
    fieldOf("Omleiding of extra route").click();
    choose("Winterpas");
    choose("Rood");
    resolve();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ vehicle_number: "5512", note: "Druk", detour: false, wallet_item_id: null });
    expect(api.calls.find((call) => call.url.startsWith("/v1/line-colors/"))?.body).toEqual({ color: "#0056A4", base_version: 0 });
    expect(api.state.lines.filter((line) => line.public_number === "3")).toHaveLength(1);
  });

  // A second try reads first, and still sends what the form held at the
  // click: a stop typed while it read is no part of the ride.
  it("sends the stops of the click for a second try, whatever is typed while it reads", async () => {
    const api = playedApi({ today, ...network });
    const { app, went } = appAround(api);
    await showNewRide(app, still);
    fill();
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));
    delete api.hooks.before;
    const { promise, resolve } = Promise.withResolvers<void>();
    let reading = false;
    api.hooks.wait = (request) => {
      if (!request.url.startsWith("/v1/changes")) return undefined;
      reading = true;
      return promise;
    };

    submit();
    await vi.waitFor(() => expect(reading).toBe(true));
    type(fieldOf("Naar (halte)"), "Voorbeeldgem Kerk");
    resolve();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api).at(-1)?.body).toMatchObject({ from_stop_id: stops.station.id, to_stop_id: stops.market.id });
  });

  // A stop that was picked from the list is that stop, by its id. When it is
  // gone by the second try, wiped on another device, the form does not look
  // for another stop of the same name: it says so at the field, sends
  // nothing, and the list no longer offers it.
  it.each([
    ["Van (halte)", "from_stop_id"],
    ["Naar (halte)", "to_stop_id"],
  ] as const)("refuses a picked stop in %s that is gone by the second try, and does not take another of its name", async (label, key) => {
    const market = (n: number, municipality: string) => ({ id: playedId(30 + n), name: "Markt", municipality, version: 30 + n, deleted: false });
    const [inTeststad, inVoorbeeldgem] = [market(1, "Teststad"), market(2, "Voorbeeldgem")];
    const { api, went } = await open({ stops: [...network.stops, inTeststad, inVoorbeeldgem] });
    const options = () => listOf(label).map((option) => option.textContent);
    fill();
    type(fieldOf(label), "markt");
    listOf(label).find((option) => option.textContent === "Markt, Teststad")?.click();
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));
    delete api.hooks.before;
    // Another device wipes the stop that was picked.
    const wiped = api.state.stops.find((stop) => stop.id === inTeststad.id);
    if (wiped) Object.assign(wiped, { deleted: true, version: 600 });

    submit();

    await vi.waitFor(() => expect(errorOf(label)).toBe(t("network.error.stopGone")));
    expect(rideWrites(api)).toHaveLength(1);
    expect(api.state.rides).toEqual([]);
    expect(went).toEqual([]);

    // Another try changes nothing: the stop has to be picked or typed again.
    submit();
    await vi.waitFor(() => expect(api.calls.filter((call) => call.url.startsWith("/v1/changes"))).toHaveLength(3));
    await new Promise((settle) => setTimeout(settle, 20));
    expect(errorOf(label)).toBe(t("network.error.stopGone"));
    expect(rideWrites(api)).toHaveLength(1);

    type(fieldOf(label), "markt");
    expect(options()).toEqual(["Markt, Voorbeeldgem", "Teststad Markt"]);
    listOf(label).find((option) => option.textContent === "Markt, Voorbeeldgem")?.click();
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api).at(-1)?.body).toMatchObject({ [key]: inVoorbeeldgem.id });
  });

  // A second try reads first. Someone who left the form while it read sent
  // nothing: the ride stays as it was, and no message or window shows.
  it("sends nothing for a second try when the visitor left while it read", async () => {
    let onShow = true;
    const api = playedApi({ today, ...network });
    const { app, went } = appAround(api);
    await showNewRide(app, () => onShow);
    fill();
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));
    delete api.hooks.before;
    const { promise, resolve } = Promise.withResolvers<void>();
    let reading = false;
    api.hooks.wait = (request) => {
      if (!request.url.startsWith("/v1/changes")) return undefined;
      reading = true;
      return promise;
    };

    submit();
    await vi.waitFor(() => expect(reading).toBe(true));
    onShow = false;
    resolve();
    await new Promise((settle) => setTimeout(settle, 20));

    expect(rideWrites(api)).toHaveLength(1);
    expect(api.state.rides).toEqual([]);
    expect(went).toEqual([]);
    expect(dialog()).toBeNull();
  });

  it("switches the button off while the ride is on its way", async () => {
    const { went } = await open();
    fill();
    submit();

    expect(named("Rit bewaren").getAttribute("aria-busy")).toBe("true");
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
  });
});

describe("the form of a ride that exists", () => {
  const ride = rideOf(3, { service_date: "2026-12-20", departure_delay_min: 3, arrival_delay_min: -1, note: "Druk", vehicle_number: "5512", detour: true });

  it("shows the ride as it is", async () => {
    await edit({ rides: [ride] }, `?id=${ride.id}`);

    expect(document.querySelector("h1")?.textContent).toBe("Rit bewerken");
    expect(document.title).toBe("Turfer · rit bewerken");
    expect(texts(".page-action .button-row > *")).toEqual(["Wijziging bewaren", "Annuleren"]);
    expect(fieldOf("Datum").value).toBe("20/12/2026");
    expect(fieldOf("Lijn").value).toBe("3");
    expect(fieldOf("Van (halte)").value).toBe("Teststad Station");
    expect(fieldOf("Naar (halte)").value).toBe("Teststad Markt");
    expect(fieldOf("Gepland vertrek").value).toBe("07:42");
    expect(fieldOf("Geplande aankomst").value).toBe("07:51");
    expect(fieldOf("Vertraging bij vertrek in minuten (optioneel)").value).toBe("+3");
    expect(fieldOf("Vertraging bij aankomst in minuten (optioneel)").value).toBe("-1");
    expect(fieldOf("Afstand in km (optioneel)").value).toBe("2,1");
    expect(fieldOf("Voertuignummer (optioneel)").value).toBe("5512");
    expect(fieldOf("Notitie (optioneel)").value).toBe("Druk");
    expect(fieldOf("Omleiding of extra route").checked).toBe(true);
  });

  // A ride that is changed shows what it has. An empty delay stays empty:
  // saving changes nothing that was not touched.
  it("keeps an empty delay empty", async () => {
    const unknown = { ...ride, departure_delay_min: null, arrival_delay_min: null };
    const { api, went } = await edit({ rides: [unknown] }, `?id=${ride.id}`);

    expect(fieldOf("Vertraging bij vertrek in minuten (optioneel)").value).toBe("");
    expect(fieldOf("Vertraging bij aankomst in minuten (optioneel)").value).toBe("");
    type(fieldOf("Notitie (optioneel)"), "Rustig");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ departure_delay_min: null, arrival_delay_min: null, note: "Rustig" });
  });

  it("writes the change on the version it saw", async () => {
    const { api, went } = await edit({ rides: [ride] }, `?id=${ride.id}`);
    type(fieldOf("Geplande aankomst"), "7:55");
    type(fieldOf("Notitie (optioneel)"), "");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(api.writes()).toEqual([`PUT /v1/rides/${ride.id}`]);
    expect(rideWrites(api)[0]?.body).toMatchObject({ base_version: ride.version, planned_arrival: "07:55", note: null, distance_m: 2100, detour: true });
    expect(api.state.rides).toHaveLength(1);
  });

  // A ride took the route it took. When that route was wiped since and
  // another one fits now, changing the note must not move the ride onto it.
  it("keeps the route of a ride whose line and stops stay as they were", async () => {
    const route = (n: number, deleted: boolean) => ({ id: playedId(60 + n), line_id: lines.three.id, stop_ids: [stops.station.id, stops.market.id], version: 60 + n, deleted });
    const [taken, later] = [route(1, true), route(2, false)];
    const onRoute = { ...ride, route_id: taken.id };
    const { api, went } = await edit({ rides: [onRoute], routes: [taken, later] }, `?id=${ride.id}`);
    type(fieldOf("Notitie (optioneel)"), "Rustig");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ route_id: taken.id, note: "Rustig" });
  });

  // A ride that was logged without a route took no route the form knows of.
  // A route that fits now is not one it took: it stays without one.
  it("keeps a ride without a route without one while its line and stops stay as they were", async () => {
    const fits = { id: playedId(61), line_id: lines.three.id, stop_ids: [stops.station.id, stops.market.id], version: 61, deleted: false };
    const { api, went } = await edit({ rides: [{ ...ride, route_id: null }], routes: [fits] }, `?id=${ride.id}`);
    type(fieldOf("Notitie (optioneel)"), "Rustig");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ route_id: null, note: "Rustig" });
  });

  it("takes the route that fits once the stops of a ride change", async () => {
    const taken = { id: playedId(61), line_id: lines.three.id, stop_ids: [stops.station.id, stops.market.id], version: 61, deleted: false };
    const other = { id: playedId(62), line_id: lines.three.id, stop_ids: [stops.station.id, stops.church.id], version: 62, deleted: false };
    const { api, went } = await edit({ rides: [{ ...ride, route_id: taken.id }], routes: [taken, other] }, `?id=${ride.id}`);
    type(fieldOf("Naar (halte)"), "Voorbeeldgem Kerk");
    submit();

    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ route_id: other.id });
  });

  // The change came through and its answer got lost: the next try reads,
  // finds the ride as it sent it, and writes a correction on that version.
  it("builds the next try on a change whose answer got lost", async () => {
    const { api, went } = await edit({ rides: [ride] }, `?id=${ride.id}`);
    type(fieldOf("Geplande aankomst"), "7:55");
    api.hooks.after = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));
    const written = api.state.rides[0]?.version;

    delete api.hooks.after;
    type(fieldOf("Geplande aankomst"), "7:56");
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));

    expect(rideWrites(api).map((call) => (call.body as { base_version: number }).base_version)).toEqual([ride.version, written]);
    expect(api.state.rides).toMatchObject([{ planned_arrival: "07:56" }]);
  });

  // The change never arrived, and another device changed the ride since.
  // The ride the next try reads is not what this form sent, so its version
  // is not the form's to build on: the conflict stays one.
  it("keeps a conflict with another device, also after a try without an answer", async () => {
    const { api, went } = await edit({ rides: [ride] }, `?id=${ride.id}`);
    type(fieldOf("Geplande aankomst"), "7:55");
    api.hooks.before = (request) => (request.method === "PUT" ? "offline" : undefined);
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.unknown")));

    delete api.hooks.before;
    const other = api.state.rides[0];
    if (other) Object.assign(other, { note: "Elders gewijzigd", version: 500 });
    submit();
    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.conflict")));

    expect(api.state.rides[0]).toMatchObject({ note: "Elders gewijzigd", planned_arrival: "07:51", version: 500 });
    expect(went).toEqual([]);
  });

  it("says so when another device changed the ride in the meantime", async () => {
    const { api, went } = await edit({ rides: [ride] }, `?id=${ride.id}`);
    const other = api.state.rides[0];
    if (other) Object.assign(other, { note: "Elders gewijzigd", version: 500 });
    type(fieldOf("Geplande aankomst"), "7:55");
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.conflict")));
    expect(went).toEqual([]);
    expect(api.state.rides[0]?.note).toBe("Elders gewijzigd");
  });

  it("keeps a product that was wiped since, under its name", async () => {
    const pass = { id: playedId(40), kind: "own" as const, name: "Winterpas", price_cents: 3100, first_day: "2026-12-01", last_day: "2027-02-28", minimum_rides: 10, version: 30, deleted: true };
    const { api, went } = await edit({ rides: [{ ...ride, wallet_item_id: pass.id }], wallet: [pass] }, `?id=${ride.id}`);

    expect(radio("Winterpas (gewist)").checked).toBe(true);
    type(fieldOf("Geplande aankomst"), "7:55");
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ wallet_item_id: pass.id });
  });

  it("says that a note cannot be read now, and keeps it when the field stays empty", async () => {
    await edit({ rides: [{ ...ride, note: null, note_unreadable: true }] }, `?id=${ride.id}`);

    expect(fieldOf("Notitie (optioneel)").value).toBe("");
    expect(document.querySelector("form")?.textContent).toContain(t("rideForm.noteUnreadable"));
  });

  it.each([
    ["an id that no ride has", `?id=${playedId(777)}`],
    ["a ride that was wiped", `?id=${playedId(104)}`],
    ["no id", ""],
    ["something that is no id", "?id=nonsense"],
  ])("shows the not-found screen for %s", async (_name, search) => {
    await edit({ rides: [ride, rideOf(4, { deleted: true, planned_departure: "10:00" })] }, search);

    expect(document.querySelector("h1")?.textContent).toBe("Niet gevonden");
    expect(document.querySelector("form")).toBeNull();
    // As on every screen: the way to the rides and sign-out (CodeRabbit on #108).
    expect(document.querySelector("header .account-link")?.textContent).toBe("Mijn ritten");
    expect([...document.querySelectorAll("header .menu__panel button")].map((button) => button.textContent)).toEqual(["Afmelden"]);
  });
});

describe("the return of a ride", () => {
  it("starts from the ride the other way round, today, with its distance", async () => {
    const out = rideOf(5, { service_date: "2026-12-18", line_id: lines.seventy.id, from_stop_id: stops.church.id, to_stop_id: stops.station.id, distance_m: 8400 });
    const { api, went } = await open({ rides: [out] }, `?return=${out.id}`);

    expect(document.querySelector("h1")?.textContent).toBe("Nieuwe rit");
    expect(fieldOf("Datum").value).toBe("21/12/2026");
    expect(fieldOf("Lijn").value).toBe("70a");
    expect(fieldOf("Van (halte)").value).toBe("Teststad Station");
    expect(fieldOf("Naar (halte)").value).toBe("Voorbeeldgem Kerk");
    expect(fieldOf("Gepland vertrek").value).toBe("");
    expect(fieldOf("Afstand in km (optioneel)").value).toBe("8,4");

    type(fieldOf("Gepland vertrek"), "17:05");
    submit();
    await vi.waitFor(() => expect(went).toEqual(["/app/rides"]));
    expect(rideWrites(api)[0]?.body).toMatchObject({ base_version: 0, from_stop_id: stops.station.id, to_stop_id: stops.church.id, distance_m: 8400 });
    expect(api.state.rides).toHaveLength(2);
  });
});

// Beside the form on a wide screen, never on a phone: the stops of the route
// of the line, as the route maker shows them but only to read (a wish of
// 2026-12-22, built in step 3.7).
describe("the stops of the line beside the form", () => {
  const twoColumns = () => vi.spyOn(window, "getComputedStyle").mockReturnValue({ gridTemplateColumns: "416px 416px" } as CSSStyleDeclaration);
  afterEach(() => vi.restoreAllMocks());
  const route = routeOf(1, lines.three.id, [stops.station.id, stops.market.id, stops.church.id]);
  const segments = [segmentOf(stops.station.id, stops.market.id, 800, 120)];
  const overview = () => document.querySelector('[aria-label="Haltes van lijn 3"]');
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("shows the stops of the route of the line, with what lies between them, once a line is chosen", async () => {
    twoColumns();
    await open({ routes: [route], segments });
    await settled();
    expect(overview()).toBeNull();
    expect(document.querySelector("main")?.textContent).toContain("Kies een lijn met een route, en haar haltes staan hier.");

    type(fieldOf("Lijn"), "3");

    expect(texts(".route-stops__name")).toEqual(["Teststad Station", "Teststad Markt", "Voorbeeldgem Kerk"]);
    expect(texts(".route-stops__segment")).toEqual(["0,8 km · 2 min", "Nog in te vullen"]);
    expect(document.querySelector("main")?.textContent).toContain("3 haltes · nog 1 stukje zonder afstand · nog 1 stukje zonder rittijd");
    // Only to read: no control in it.
    expect(overview()?.querySelectorAll("button, input")).toHaveLength(0);
  });

  it("says when the line has no route yet", async () => {
    twoColumns();
    await open({ routes: [route], segments });
    await settled();

    type(fieldOf("Lijn"), "70a");

    expect(overview()).toBeNull();
    expect(document.querySelector("main")?.textContent).toContain("Lijn 70a heeft nog geen route.");
  });

  it("shows the route the ride takes when the line has more than one", async () => {
    twoColumns();
    const other = routeOf(2, lines.three.id, [stops.church.id, stops.market.id]);
    await open({ routes: [route, other], segments });
    await settled();

    type(fieldOf("Lijn"), "3");
    expect(texts(".route-stops__name")).toEqual(["Teststad Station", "Teststad Markt", "Voorbeeldgem Kerk"]);
    type(fieldOf("Van (halte)"), "Voorbeeldgem Kerk");
    type(fieldOf("Naar (halte)"), "Teststad Markt");

    // Both routes share the way between the two stops: the one that runs
    // the way the ride goes.
    expect(texts(".route-stops__name")).toEqual(["Voorbeeldgem Kerk", "Teststad Markt"]);
  });

  it("shows the route back for a ride back, where the way back runs along other stops", async () => {
    twoColumns();
    const bridge = stopOf(4, "Teststad Brug");
    const back = routeOf(2, lines.three.id, [stops.church.id, bridge.id, stops.station.id]);
    await open({ stops: [...network.stops, bridge], routes: [route, back], segments });
    await settled();

    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Voorbeeldgem Kerk");
    type(fieldOf("Naar (halte)"), "Teststad Station");

    expect(texts(".route-stops__name")).toEqual(["Voorbeeldgem Kerk", "Teststad Brug", "Teststad Station"]);
  });

  it("shows the first route of the line when no route has both stops of the ride", async () => {
    twoColumns();
    const bridge = stopOf(4, "Teststad Brug");
    await open({ stops: [...network.stops, bridge], routes: [route, routeOf(2, lines.three.id, [stops.church.id, stops.market.id])], segments });
    await settled();

    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Teststad Station");
    type(fieldOf("Naar (halte)"), "Teststad Brug");

    expect(texts(".route-stops__name")).toEqual(["Teststad Station", "Teststad Markt", "Voorbeeldgem Kerk"]);
    expect(document.querySelector("main")?.textContent).not.toContain("rijden anders");
  });

  it("shows no route when two routes of the line run the way of the ride along different stops, and says so", async () => {
    twoColumns();
    const bridge = stopOf(4, "Teststad Brug");
    const other = routeOf(2, lines.three.id, [stops.station.id, bridge.id, stops.church.id]);
    await open({ stops: [...network.stops, bridge], routes: [route, other], segments });
    await settled();

    type(fieldOf("Lijn"), "3");
    type(fieldOf("Van (halte)"), "Teststad Station");
    type(fieldOf("Naar (halte)"), "Voorbeeldgem Kerk");

    expect(overview()).toBeNull();
    expect(document.querySelector("main")?.textContent).toContain("Je routes van lijn 3 rijden anders tussen deze haltes.");
  });

  it("is not there on a phone", async () => {
    await open({ routes: [route], segments });
    await settled();

    type(fieldOf("Lijn"), "3");

    expect(document.querySelector(".route-stops")).toBeNull();
    expect(document.querySelector("main")?.textContent).not.toContain("Kies een lijn met een route");
  });
});

// A save of a ride writes more than one row: a line and stops the form
// makes, and the colour, before the ride. When the ride is not kept, the
// form says what of the save is, after the reason, and only of what it
// shows now (api/client.md, rule 7; step 3.9b).
describe("what a save kept before its ride", () => {
  const refuseRide = (api: ReturnType<typeof playedApi>, status: number, code: string) =>
    (api.hooks.before = (request) => (request.url.startsWith("/v1/rides/") ? { status, body: { code } } : undefined));

  it("says it after the reason the ride is not kept", async () => {
    const { api } = await open();
    fill();
    type(fieldOf("Lijn"), "44");
    type(fieldOf("Naar (halte)"), "Teststad Nieuwbouw");
    choose("Rood");
    refuseRide(api, 409, "version_conflict");
    submit();

    await vi.waitFor(() => expect(formError()).toBe(`${t("rideForm.error.conflict")} Wel bewaard: lijn 44, halte Teststad Nieuwbouw en de kleur van lijn 44.`));
  });

  it("says it alone once the dialog of a rule is closed", async () => {
    const { api } = await open();
    fill();
    type(fieldOf("Lijn"), "44");
    refuseRide(api, 409, "ride_departure_taken");
    submit();
    await vi.waitFor(() => expect(dialog()?.open).toBe(true));

    named("Begrepen", dialog() ?? document).click();
    await vi.waitFor(() => expect(formError()).toBe("Wel bewaard: lijn 44."));
  });

  it("says nothing of a line it made that is no longer on show", async () => {
    const { api } = await open();
    fill();
    type(fieldOf("Lijn"), "44");
    refuseRide(api, 400, "validation_failed");
    submit();
    await vi.waitFor(() => expect(formError()).toBe(`${t("rideForm.error.refused")} Wel bewaard: lijn 44.`));

    type(fieldOf("Lijn"), "3");
    document.querySelector(".form__error")?.replaceChildren();
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.refused")));
  });

  // A bus and a tram of one number are two lines, each with its own colour:
  // the colour kept for the bus is no colour of the tram on show (review of
  // CodeRabbit on turfer#103).
  it("says nothing of the colour of another line of the number", async () => {
    const tram = { ...lines.three, id: playedId(19), mode: "tram" as const, version: 9 };
    const { api } = await open({ lines: [...network.lines, tram], stops: network.stops, lineColors: [{ line_id: tram.id, color: "#0056A4", version: 50, deleted: false }] });
    fill();
    choose("Rood");
    refuseRide(api, 400, "validation_failed");
    submit();
    await vi.waitFor(() => expect(formError()).toBe(`${t("rideForm.error.refused")} Wel bewaard: de kleur van lijn 3.`));

    choose("Tram");
    choose("Rood");
    api.hooks.before = (request) => (request.url.startsWith("/v1/line-colors/") ? "offline" : undefined);
    document.querySelector(".form__error")?.replaceChildren();
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));
    expect(api.state.lineColors.find((row) => row.line_id === tram.id)?.color).toBe("#0056A4");
  });

  // A number and a kind do not tell two lines apart: another device can give
  // a line the form made the number of the line on show. What is kept is
  // said of the line on show by its id (review of CodeRabbit on
  // turfer#103).
  it("says nothing of a line it made that another device gave the number of the line on show", async () => {
    const ride = rideOf(1);
    const { api } = await edit({ ...network, rides: [ride] }, `?id=${ride.id}`);
    type(fieldOf("Lijn"), "44");
    choose("Rood");
    refuseRide(api, 400, "validation_failed");
    submit();
    await vi.waitFor(() => expect(formError()).toBe(`${t("rideForm.error.refused")} Wel bewaard: lijn 44 en de kleur van lijn 44.`));
    // Another device gives line 44 the number 3: two buses 3 now, and the
    // form keeps the one the ride has.
    const made = api.state.lines.find((line) => line.public_number === "44");
    expect(api.handle({ method: "PUT", url: `/v1/lines/${made?.id ?? ""}`, body: { public_number: "3", mode: "bus", base_version: made?.version ?? 0 } })).toMatchObject({ status: 200 });

    type(fieldOf("Lijn"), "3");
    choose("Rood");
    api.hooks.before = (request) => (request.url.startsWith("/v1/line-colors/") ? "offline" : undefined);
    document.querySelector(".form__error")?.replaceChildren();
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.notSaved")));
  });

  it("says nothing of a colour that another device changed since", async () => {
    const { api } = await open({ lineColors: [{ line_id: lines.three.id, color: "#0056A4", version: 50, deleted: false }] });
    fill();
    choose("Rood");
    refuseRide(api, 400, "validation_failed");
    submit();
    await vi.waitFor(() => expect(formError()).toBe(`${t("rideForm.error.refused")} Wel bewaard: de kleur van lijn 3.`));

    // Another device paints the line: the picked colour meets it on the
    // next try, and the form shows the other device's. Its own colour is no
    // longer kept, and the form says nothing of it.
    api.state.lineColors[0] = { line_id: lines.three.id, color: "#15882E", version: 990, deleted: false };
    document.querySelector(".form__error")?.replaceChildren();
    submit();

    await vi.waitFor(() => expect(formError()).toBe(t("rideForm.error.colourConflict", { line: "3" })));
  });
});

// @vitest-environment happy-dom
// The statistics at /app/stats, on the made-up rides of the golden test: the
// screen shows what the artefact showed for them (tests/core/golden.json),
// with the rides per line, how often each ran late, the stops visited most
// and the rewards. The server is the played API; e2e/stats.spec.ts opens the
// same screen in real browsers.
import { type Ride, rideWriteFields } from "@turfer/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showStats } from "../../apps/web/src/stats.ts";
import golden from "../core/golden.json" with { type: "json" };
import { appAround, named, still, texts } from "./app-fixture.ts";
import { goldenAccount, goldenRides, goldenToday } from "./golden-account.ts";
import { type PlayedOptions, playedApi, playedId } from "./played-api.ts";

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function open(options: Partial<PlayedOptions> = {}, visible = still) {
  const api = playedApi({ today: goldenToday, ...structuredClone(goldenAccount), ...options });
  const { app, went } = appAround(api, { day: goldenToday });
  await showStats(app, visible);
  return { api, app, went };
}

const tiles = (): Record<string, string> =>
  Object.fromEntries(
    [...document.querySelectorAll(".tile")].map((tile) => [tile.querySelector("dt")?.textContent ?? "", tile.querySelector(".tile__value")?.textContent ?? ""]),
  );

// The rewards as their list shows them: each button with its name and how
// far it is, in the order of the list.
const rewardButtons = () => [...document.querySelectorAll<HTMLButtonElement>("ul[aria-label='Beloningen'] button")];
const rewardRows = () => rewardButtons().map((button) => button.textContent);
// What each reward says under it once tapped, one after the other: a tap
// on the next closes the one before, and a last tap closes the last.
function meanings(): string[][] {
  const shown: string[][] = [];
  for (const button of rewardButtons()) {
    button.click();
    const open = [...document.querySelectorAll<HTMLElement>(".progress-list__detail")].filter((detail) => !detail.hidden);
    shown.push(open.flatMap((detail) => [...detail.querySelectorAll("p")].map((line) => line.textContent ?? "")));
  }
  rewardButtons().at(-1)?.click();
  return shown;
}

// The fields a write of a ride sends, from a ride of the account.
const writeOf = (ride: Ride) => Object.fromEntries(rideWriteFields.map((field) => [field, ride[field]])) as Omit<Ride, "id" | "version" | "deleted">;

describe("the statistics", () => {
  // A write of another screen may end while this one is on show: a ride kept
  // in a form that was left before its answer came (api/client.md, part 5).
  // Found in a review of the whole code: the figures missed that ride until
  // the screen was opened again.
  // Found by CodeRabbit: the keyboard came back by its place in the screen,
  // so a first ride, which puts stops before the rewards, moved it from a
  // reward to a stop; and a reward that was open closed.
  it("keep the keyboard on the same reward, and that reward open, when a ride is kept meanwhile", async () => {
    const { app } = await open({ rides: [] });
    const reward = () => rewardButtons()[1]!;
    const name = reward().querySelector(".progress-list__name")?.textContent;
    reward().click();
    reward().focus();
    const first = goldenRides[0]!;
    await app.client.putRide(playedId(992), { ...writeOf(first), planned_departure: "05:03", planned_arrival: "05:33", base_version: 0 });

    expect(document.querySelectorAll("a[href^='/app/stops/stop']").length).toBeGreaterThan(0);
    const now = rewardButtons().find((button) => button.querySelector(".progress-list__name")?.textContent === name);
    expect(document.activeElement).toBe(now);
    expect(now?.getAttribute("aria-expanded")).toBe("true");
  });

  it("count a ride that is kept while they are on show", async () => {
    const { app } = await open();
    const before = tiles()["Totale reistijd"];
    const first = goldenRides[0]!;
    await app.client.putRide(playedId(990), {
      ...writeOf(first),
      planned_departure: "05:01",
      planned_arrival: "05:31",
      departure_delay_min: 0,
      arrival_delay_min: 0,
      base_version: 0,
    });

    // Thirty minutes more.
    expect(tiles()["Totale reistijd"]).toBe("12 u 45 min");
    expect(before).toBe("12 u 15 min");
  });

  it("show the figures of the artefact for the same rides, in its order", async () => {
    await open();
    const shown = Object.entries(tiles());
    const ofArtefact = Object.keys(golden.statistics.shown).length;

    expect(document.title).toBe("Turfer · statistieken");
    expect(document.querySelector("h1")?.textContent).toBe("Statistieken");
    expect(Object.fromEntries(shown.slice(0, ofArtefact))).toEqual(golden.statistics.shown);
    expect(shown.slice(0, ofArtefact).map(([label]) => label)).toEqual(Object.keys(golden.statistics.shown));
  });

  // After the ten of the artefact: the rides by bus and by tram, by the mode
  // of their line. In the golden account T2 is a tram, the others a bus.
  // Wide screens (wish (d), Beslissingen 2026-12-30): the four cards stand
  // side by side once two pairs fit, two by two below that, never three and
  // one; the tiles stay four in a row above them, edge on edge.
  it("set the four cards in two pairs, which stand side by side where both fit", async () => {
    await open();
    const pairs = document.querySelector("main .columns--pairs");

    expect([...(pairs?.children ?? [])].map((pair) => [pair.className, [...pair.querySelectorAll(".section-header h2")].map((title) => title.textContent)])).toEqual([
      ["columns columns--narrow", ["Lijnen", "Stiptheid per lijn"]],
      ["columns columns--narrow", ["Meest bezochte haltes", "Beloningen"]],
    ]);
    expect(document.querySelector("main .tile-grid")?.className).toBe("tile-grid");
  });

  it("then show the rides by bus and by tram", async () => {
    await open();
    const shown = Object.entries(tiles());

    expect(shown.slice(Object.keys(golden.statistics.shown).length)).toEqual([
      ["Met de bus", "27"],
      ["Met de tram", "2"],
    ]);
  });

  // A ride whose line the account no longer has counts for neither.
  it("leave out a ride whose line is gone from bus and tram", async () => {
    const [tram] = goldenAccount.lines.filter((line) => line.mode === "tram");
    await open({ lines: goldenAccount.lines.filter((line) => line !== tram) });

    expect(tiles()["Met de tram"]).toBe("0");
    expect(tiles()["Met de bus"]).toBe("27");
  });

  it("name the longest ride by its stops, with the arrow drawn by the sign", async () => {
    await open();
    const longest = [...document.querySelectorAll(".tile")].find((tile) => tile.querySelector("dt")?.textContent === "Langste rit");

    expect(longest?.querySelector(".tile__detail")?.textContent).toBe("Haven →naar Molenwijk");
  });

  it("show the five lines taken most, how often each ran late, and the stops visited most", async () => {
    await open();
    const [lines, late] = [...document.querySelectorAll<HTMLElement>(".bars")];

    expect(lines?.getAttribute("aria-label")).toBe("Lijnen");
    expect([...(lines?.children ?? [])].map((row) => row.textContent)).toEqual(
      golden.statistics.topLines.map((line) => `${line.name}Lijn ${line.name}${String(line.rides)}×`),
    );
    expect(late?.className).toBe("bars bars--late");
    expect([...(late?.children ?? [])].map((row) => row.querySelector(".bars__count")?.textContent)).toEqual(
      golden.statistics.punctuality.map((line) => `${String(line.late)} van ${String(line.known)} te laat`),
    );
    // A ranking: the place, the name and how often, on one line, each name
    // a link to the screen of its stop.
    const visited = "ol.ranking[aria-label='Meest bezochte haltes']";
    expect(texts(`${visited} .ranking__place`)).toEqual(golden.statistics.topStops.map((_, at) => String(at + 1)));
    expect(texts(`${visited} .ranking__name`)).toEqual(golden.statistics.topStops.map((stop) => stop.name));
    expect(texts(`${visited} .ranking__value`)).toEqual(golden.statistics.topStops.map((stop) => `${String(stop.visits)}×`));
    const links = [...document.querySelectorAll(`${visited} .ranking__name a`)];
    expect(links.map((link) => link.textContent)).toEqual(golden.statistics.topStops.map((stop) => stop.name));
    for (const link of links) {
      const id = new URL(link.getAttribute("href") ?? "", "http://turfer.invalid").searchParams.get("id");
      expect(link.getAttribute("href")).toBe(`/app/stops/stop?id=${String(id)}`);
      expect(goldenAccount.stops.find((stop) => stop.id === id)?.name).toBe(link.textContent);
    }
  });

  // 29 rides on the pass, with transfers, weekends and long rides: these
  // rides earn every reward of the artefact, as the pass of € 27,50 is paid
  // back at the 12th ride.
  it("show every reward in one list, earned, with its condition under it on a tap", async () => {
    await open();
    const rewards = document.querySelector("ul[aria-label='Beloningen']");

    expect(texts(".card h2").includes("Beloningen")).toBe(true);
    expect(rewards?.closest(".progress-list")).not.toBeNull();
    expect(rewardRows()).toEqual(
      ["Eerste halte", "Vijf ritten", "Minimumdoel", "Slimmer dan losse tickets", "Terugverdiend", "Bonusrit", "Twee lijnen", "Dubbele dag", "Weekendrit", "Rit van 30 min", "Overstapper"].map(
        (name) => `${name} Behaald`,
      ),
    );
    // What a reward means shows under it only once it is tapped.
    expect(document.querySelectorAll(".progress-list__detail:not([hidden])")).toHaveLength(0);
    expect(meanings()).toEqual([
      ["Je eerste rit"],
      ["5 ritten"],
      ["Het minimumdoel van een pas"],
      ["Een pas goedkoper dan losse tickets, vóór ze zich terugverdient"],
      ["Een pas die zich terugverdient"],
      ["Een rit voorbij terugverdiend"],
      ["2 verschillende lijnen"],
      ["2 ritten op één dag"],
      ["Een rit op zaterdag of zondag"],
      ["Een rit van minstens 30 minuten"],
      ["Opnieuw opgestapt binnen 60 minuten"],
    ]);
    expect(rewards?.closest(".card")?.querySelector(".section-header__count")?.textContent).toBe("11 van 11");
  });

  // Three rides of twenty minutes on one line, on three weekdays, without a
  // pass: the earned first, then from the nearest to the farthest, and the
  // milestones of a pass last, with the reason in the place of a bar.
  it("show how far each reward is, the earned first, then the nearest, and those without a pass last", async () => {
    const weekday = (n: number) => ({
      ...goldenAccount.rides[0]!,
      id: playedId(900 + n),
      version: 900 + n,
      service_date: `2026-12-1${String(3 + n)}`,
      planned_departure: "07:00",
      planned_arrival: "07:20",
      departure_delay_min: null,
      arrival_delay_min: null,
      wallet_item_id: null,
    });
    await open({ rides: [weekday(1), weekday(2), weekday(3)], wallet: [] });

    expect(rewardRows()).toEqual([
      "Eerste halte Behaald",
      "Rit van 30 min 20 van 30 min",
      "Vijf ritten 3 van 5",
      "Twee lijnen 1 van 2",
      "Dubbele dag 1 van 2",
      "Weekendrit 0 van 1",
      "Overstapper 0 van 1",
      "Minimumdoel Nog geen pas",
      "Slimmer dan losse tickets Nog geen pas",
      "Terugverdiend Nog geen pas",
      "Bonusrit Nog geen pas",
    ]);
    const bars = rewardButtons().map((button) => button.querySelector<HTMLElement>(".progress")?.style.getPropertyValue("--progress") ?? null);
    expect(bars).toEqual(["100%", "67%", "60%", "50%", "50%", "0%", "0%", null, null, null, null]);
    expect(meanings()).toEqual([
      ["Je eerste rit"],
      ["Een rit van minstens 30 minuten", "Je langste rit tot nu toe duurde 20 minuten."],
      ["5 ritten", "Nog 2 ritten."],
      ["2 verschillende lijnen", "Nog 1 lijn die je nog niet nam."],
      ["2 ritten op één dag", "Op je beste dag nam je 1 van de 2 ritten."],
      ["Een rit op zaterdag of zondag", "Nog geen rit op zaterdag of zondag."],
      ["Opnieuw opgestapt binnen 60 minuten", "Nog geen rit binnen 60 minuten na een andere."],
      ["Het minimumdoel van een pas", "Deze beloning hoort bij een pas, en je hebt nog geen pas in Turfer."],
      ["Een pas goedkoper dan losse tickets, vóór ze zich terugverdient", "Deze beloning hoort bij een pas, en je hebt nog geen pas in Turfer."],
      ["Een pas die zich terugverdient", "Deze beloning hoort bij een pas, en je hebt nog geen pas in Turfer."],
      ["Een rit voorbij terugverdiend", "Deze beloning hoort bij een pas, en je hebt nog geen pas in Turfer."],
    ]);
    expect(document.querySelector("ul[aria-label='Beloningen']")?.closest(".card")?.querySelector(".section-header__count")?.textContent).toBe("1 van 11");
  });

  it("show a reward in the language of the screen, and Dutch where it has none, with its explanation", async () => {
    const rewards = structuredClone(goldenAccount.rewards).slice(0, 2);
    rewards[0] = { ...rewards[0]!, name: { nl: "Eerste halte", fr: "Premier arrêt" }, explanation: { nl: "Welkom bij Turfer.", fr: "Bienvenue." } };
    await open({ rides: [], rewards });
    expect(rewardRows()).toEqual(["Eerste halte 0 van 1", "Vijf ritten 0 van 5"]);
    expect(meanings()[0]).toEqual(["Je eerste rit · Welkom bij Turfer.", "Nog 1 rit."]);

    // A screen in French: the French name where there is one, else Dutch.
    document.body.replaceChildren();
    const api = playedApi({ today: goldenToday, ...structuredClone(goldenAccount), rides: [], rewards });
    const { app } = appAround(api, { day: goldenToday });
    await showStats({ ...app, locale: "fr" }, still);
    expect(rewardRows()).toEqual(["Premier arrêt 0 van 1", "Vijf ritten 0 van 5"]);
    expect(meanings()[0]).toEqual(["Je eerste rit · Bienvenue.", "Nog 1 rit."]);
  });

  // Without prices the milestones that need money have no figure, but the
  // minimum still counts: never a guess.
  it("count the minimum of a pass without prices, and say that the others need prices", async () => {
    await open({ ageGroups: [] });
    const rows = rewardRows();

    expect(rows).toContain("Minimumdoel Behaald");
    expect(rows.slice(-3)).toEqual(["Slimmer dan losse tickets Nog geen bedrag", "Terugverdiend Nog geen bedrag", "Bonusrit Nog geen bedrag"]);
    expect(meanings().at(-1)).toEqual(["Een rit voorbij terugverdiend", "Turfer kent de prijzen voor je pas nog niet, dus rekent het hier niets uit."]);
  });

  it("say how far a pass is from its milestones, on the rides on the pass", async () => {
    await open({ rides: goldenAccount.rides.slice(0, 5) });

    expect(rewardRows()).toEqual(expect.arrayContaining(["Minimumdoel 5 van 8", "Slimmer dan losse tickets 5 van 10", "Terugverdiend 5 van 12", "Bonusrit 5 van 13"]));
    const meaning = meanings()[rewardRows().indexOf("Terugverdiend 5 van 12")];
    expect(meaning).toEqual(["Een pas die zich terugverdient", "Nog 7 ritten op je pas tot ze zich terugverdiend heeft."]);
  });

  it("say that there are no rides yet, and still show the rewards", async () => {
    await open({ rides: [] });

    expect(texts(".empty-state h2")).toEqual(["Nog geen ritten"]);
    expect(document.querySelector(".tile")).toBeNull();
    expect(rewardRows()).toHaveLength(11);
    expect(rewardRows().filter((row) => row?.endsWith("Behaald"))).toEqual([]);
  });
});

describe("the statistics, when something is in the way", () => {
  it("ask to sign in, and show no figure", async () => {
    await open({ signedIn: false });

    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(document.querySelector(".tile")).toBeNull();
  });

  it("show sign-in when the session is gone during the load, never that they cannot load", async () => {
    const played = playedApi({ today: goldenToday, ...structuredClone(goldenAccount) });
    played.hooks.before = (request) => (request.url.startsWith("/v1/changes") ? { status: 401, body: { code: "unauthenticated" } } : undefined);
    await showStats(appAround(played, { day: goldenToday }).app, still);

    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(document.body.textContent).not.toContain("konden niet geladen worden");
  });

  // The rewards and tariffs need a session too: when they are the first to
  // find it gone, that is sign-in as well.
  it("show sign-in when the shared data finds the session gone", async () => {
    const played = playedApi({ today: goldenToday, ...structuredClone(goldenAccount) });
    played.hooks.before = (request) => (request.url === "/v1/rewards" ? { status: 401, body: { code: "unauthenticated" } } : undefined);
    await showStats(appAround(played, { day: goldenToday }).app, still);

    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(document.body.textContent).not.toContain("konden niet geladen worden");
    expect(document.querySelector(".tile")).toBeNull();
  });

  // The account and the shared data are read at once. When one read fails
  // first for another reason and the other then finds the session gone,
  // sign-in wins: "cannot load" would leave the Turfer on a screen that never
  // loads, without a way to sign in (step 3.9b).
  it("show sign-in when the session is gone, also when the other read failed first", async () => {
    const played = playedApi({ today: goldenToday, ...structuredClone(goldenAccount) });
    let release: (() => void) | undefined;
    played.hooks.wait = (request) => (request.url.startsWith("/v1/changes") ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    played.hooks.before = (request) =>
      request.url.startsWith("/v1/changes") ? { status: 401, body: { code: "unauthenticated" } } : request.url === "/v1/tariffs" ? "offline" : undefined;
    const shown = showStats(appAround(played, { day: goldenToday }).app, still);
    await vi.waitFor(() => expect(release).toBeDefined());
    // The tariffs failed by now; the account answers after them.
    await new Promise((resolve) => setTimeout(resolve, 10));
    release?.();
    await shown;

    expect(named("Aanmelden met Google")).toBeTruthy();
    expect(document.body.textContent).not.toContain("konden niet geladen worden");
  });

  it("say that they cannot load when the shared data does not come", async () => {
    const played = playedApi({ today: goldenToday, ...structuredClone(goldenAccount) });
    played.hooks.before = (request) => (request.url === "/v1/tariffs" ? "offline" : undefined);
    await showStats(appAround(played, { day: goldenToday }).app, still);

    expect(document.body.textContent).toContain("Je statistieken konden niet geladen worden.");
    expect(document.querySelector(".tile")).toBeNull();
  });

  // An answer that comes after the visitor went on draws nothing.
  it("draw nothing for someone who went elsewhere while they loaded", async () => {
    const played = playedApi({ today: goldenToday, ...structuredClone(goldenAccount) });
    let release: (() => void) | undefined;
    played.hooks.wait = (request) => (request.url === "/v1/rewards" ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    let onShow = true;
    const shown = showStats(appAround(played, { day: goldenToday }).app, () => onShow);
    await vi.waitFor(() => expect(release).toBeDefined());
    onShow = false;
    document.body.replaceChildren();
    release?.();
    await shown;

    expect(document.body.textContent).toBe("");
  });
});

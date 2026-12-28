// @vitest-environment happy-dom
// The statistics at /app/stats, on the made-up rides of the golden test: the
// screen shows what the artefact showed for them (tests/core/golden.json),
// with the rides per line, how often each ran late, the stops visited most
// and the rewards. The server is the played API; e2e/stats.spec.ts opens the
// same screen in real browsers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showStats } from "../../apps/web/src/stats.ts";
import golden from "../core/golden.json" with { type: "json" };
import { appAround, named, still, texts } from "./app-fixture.ts";
import { goldenAccount, goldenToday } from "./golden-account.ts";
import { type PlayedOptions, playedApi } from "./played-api.ts";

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

// The text of each reward, as a tap on its badge shows it, one after the
// other; the last tap shows the last one, so the shelf is closed again by
// a second tap on it.
function conditions(): string[] {
  const shown: string[] = [];
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(".badge-shelf__badge")];
  for (const button of buttons) {
    button.click();
    shown.push(document.querySelector(".badge-shelf__detail")?.textContent ?? "");
  }
  buttons.at(-1)?.click();
  return shown;
}

describe("the statistics", () => {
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
  it("show every reward with its condition, earned or not yet", async () => {
    await open();
    const rewards = document.querySelector(".badge-shelf ul[aria-label='Beloningen']");

    expect(texts(".card h2").includes("Beloningen")).toBe(true);
    expect([...(rewards?.querySelectorAll(".badge") ?? [])].map((badge) => badge.textContent)).toEqual([
      "Eerste halte, behaald",
      "Vijf ritten, behaald",
      "Minimumdoel, behaald",
      "Slimmer dan losse tickets, behaald",
      "Terugverdiend, behaald",
      "Bonusrit, behaald",
      "Twee lijnen, behaald",
      "Dubbele dag, behaald",
      "Weekendrit, behaald",
      "Rit van 30 min, behaald",
      "Overstapper, behaald",
    ]);
    // The condition shows under the badges only once a badge is tapped.
    expect(document.querySelector(".badge-shelf__detail")?.textContent).toBe("");
    expect(conditions()).toEqual([
      "Eerste halte: Je eerste rit",
      "Vijf ritten: 5 ritten",
      "Minimumdoel: Het minimumdoel van een pas",
      "Slimmer dan losse tickets: Een pas goedkoper dan losse tickets, vóór ze zich terugverdient",
      "Terugverdiend: Een pas die zich terugverdient",
      "Bonusrit: Een rit voorbij terugverdiend",
      "Twee lijnen: 2 verschillende lijnen",
      "Dubbele dag: 2 ritten op één dag",
      "Weekendrit: Een rit op zaterdag of zondag",
      "Rit van 30 min: Een rit van minstens 30 minuten",
      "Overstapper: Opnieuw opgestapt binnen 60 minuten",
    ]);
    expect(rewards?.closest(".card")?.querySelector(".section-header__count")?.textContent).toBe("11 van 11");
  });

  it("show a reward in the language of the screen, and Dutch where it has none, with its explanation", async () => {
    const rewards = structuredClone(goldenAccount.rewards).slice(0, 2);
    rewards[0] = { ...rewards[0]!, name: { nl: "Eerste halte", fr: "Premier arrêt" }, explanation: { nl: "Welkom bij Turfer.", fr: "Bienvenue." } };
    await open({ rides: [], rewards });
    expect(texts(".badge")).toEqual(["Eerste halte, nog niet behaald", "Vijf ritten, nog niet behaald"]);
    expect(conditions()[0]).toBe("Eerste halte: Je eerste rit · Welkom bij Turfer.");

    // A screen in French: the French name where there is one, else Dutch.
    document.body.replaceChildren();
    const api = playedApi({ today: goldenToday, ...structuredClone(goldenAccount), rides: [], rewards });
    const { app } = appAround(api, { day: goldenToday });
    await showStats({ ...app, locale: "fr" }, still);
    expect(texts(".badge")).toEqual(["Premier arrêt, nog niet behaald", "Vijf ritten, nog niet behaald"]);
    expect(conditions()[0]).toBe("Premier arrêt: Je eerste rit · Bienvenue.");
  });

  // Without prices the milestones that need money are not earned, but the
  // minimum still counts.
  it("count the minimum of a pass without prices, and nothing that needs money", async () => {
    await open({ ageGroups: [] });
    const earned = texts(".badge--earned");

    expect(earned).toContain("Minimumdoel, behaald");
    expect(earned).not.toContain("Terugverdiend, behaald");
  });

  it("say that there are no rides yet, and still show the rewards", async () => {
    await open({ rides: [] });

    expect(texts(".empty-state h2")).toEqual(["Nog geen ritten"]);
    expect(document.querySelector(".tile")).toBeNull();
    expect(texts(".badge--earned")).toEqual([]);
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

// The statistics and the payback screen in real browsers, on every device:
// for the made-up rides of the golden test they show what the artefact
// showed (tests/core/golden.json), and then the tiles of Turfer itself. The
// API is played (e2e/played.ts); the page, its files and its headers come
// from the real server.
import type { Page } from "@playwright/test";
import { expect, test } from "./test.ts";
import golden from "../tests/core/golden.json" with { type: "json" };
import { goldenAccount, goldenToday } from "../tests/web/golden-account.ts";
import { errorsOf, playApi } from "./played.ts";

const account = { ...goldenAccount, today: goldenToday };

const tilesOf = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".tile")].map((tile) => [tile.querySelector("dt")?.textContent ?? "", tile.querySelector(".tile__value")?.textContent ?? ""]),
  );

test("shows the figures of the artefact for the same rides", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, account);
  await page.goto("/app/stats");
  await expect(page.getByRole("heading", { level: 1, name: "Statistieken" })).toBeVisible();
  await expect(page.locator(".tile").first()).toBeVisible();

  const tiles = await tilesOf(page);
  const ofArtefact = Object.keys(golden.statistics.shown).length;
  expect(Object.fromEntries(tiles.slice(0, ofArtefact))).toEqual(golden.statistics.shown);
  // The lines of T2 are a tram, the others a bus.
  expect(tiles.slice(ofArtefact)).toEqual([
    ["Met de bus", "27"],
    ["Met de tram", "2"],
  ]);
  await expect(page.getByRole("list", { name: "Lijnen" }).getByRole("listitem")).toHaveCount(5);
  await expect(page.getByText("11 van 11", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

// The stops visited most as a ranking, each a link to the screen of its
// stop; the rewards as one list, whose condition shows under a reward on a
// tap.
test("ranks the stops visited most, and shows what a reward means on a tap", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, account);
  await page.goto("/app/stats");
  const visited = page.getByRole("list", { name: "Meest bezochte haltes" });
  await expect(visited.getByRole("listitem")).toHaveCount(golden.statistics.topStops.length);
  const first = golden.statistics.topStops[0];
  await expect(visited.getByRole("listitem").first()).toHaveText(`1${String(first?.name)}${String(first?.visits)}×`);

  const rewards = page.getByRole("list", { name: "Beloningen" });
  const firstReward = rewards.getByRole("button", { name: "Eerste halte Behaald" });
  const five = rewards.getByRole("button", { name: "Vijf ritten Behaald" });
  await expect(firstReward).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("Je eerste rit")).toBeHidden();
  await firstReward.click();
  await expect(firstReward).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("Je eerste rit")).toBeVisible();
  await five.click();
  await expect(page.getByText("Je eerste rit")).toBeHidden();
  await expect(rewards.getByText("5 ritten", { exact: true })).toBeVisible();
  // The keyboard reaches a reward as any button: Enter on the open one
  // closes it. (Safari gives a button no focus on a click, so it is put on
  // the button, as Tab would.)
  await five.focus();
  await page.keyboard.press("Enter");
  await expect(five).toHaveAttribute("aria-expanded", "false");
  await expect(rewards.getByText("5 ritten", { exact: true })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await visited.getByRole("link", { name: String(first?.name) }).click();
  await expect(page).toHaveURL(/\/app\/stops\/stop\?id=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(String(first?.name));
  expect(errors).toEqual([]);
});

// The rewards as one list that scrolls in its card: beside the stops
// visited most it is as tall as that card, and alone about five rewards
// high, never fewer in sight. The earned first, then from the nearest to
// the farthest, and the milestones of a pass last without a pass, with the
// reason in the place of a bar.
test("shows how far each reward is, in one list that scrolls in its card", async ({ page }) => {
  const errors = errorsOf(page);
  const rides = goldenAccount.rides.slice(0, 3).map((ride) => ({ ...ride, wallet_item_id: null }));
  await playApi(page, { ...account, rides, wallet: [] });
  await page.goto("/app/stats");
  const rewards = page.getByRole("list", { name: "Beloningen" });
  await expect(rewards.getByRole("button")).toHaveCount(11);
  await page.evaluate(() => document.fonts.ready);

  const names = await rewards.getByRole("button").allTextContents();
  const earned = names.filter((name) => name.endsWith("Behaald"));
  expect(earned.length).toBeGreaterThan(0);
  expect(names.slice(0, earned.length)).toEqual(earned);
  expect(names.slice(-4)).toEqual(["Minimumdoel Nog geen pas", "Slimmer dan losse tickets Nog geen pas", "Terugverdiend Nog geen pas", "Bonusrit Nog geen pas"]);
  await expect(rewards.locator(".progress")).toHaveCount(7);

  const measured = await page.evaluate(() => {
    const list = document.querySelector(".progress-list");
    const card = list?.closest(".card");
    const stops = document.querySelector("ol[aria-label='Meest bezochte haltes']")?.closest(".card");
    if (!(list instanceof HTMLElement) || !card || !stops) throw new Error("No list of rewards beside the stops");
    const box = list.getBoundingClientRect();
    const rows = [...list.querySelectorAll("li")].map((row) => row.getBoundingClientRect());
    return {
      side: Math.abs(card.getBoundingClientRect().top - stops.getBoundingClientRect().top) < 1,
      card: card.getBoundingClientRect().height,
      stops: stops.getBoundingClientRect().height,
      list: box.height,
      room: parseFloat(getComputedStyle(list).minHeight),
      // The inside of the card ends above its padding and its line.
      cardBottom: card.getBoundingClientRect().bottom - parseFloat(getComputedStyle(card).paddingBottom) - parseFloat(getComputedStyle(card).borderBottomWidth),
      // The list reaches past its goals by the room of the focus ring.
      listBottom: box.bottom - parseFloat(getComputedStyle(list).paddingBottom),
      scrolls: list.scrollHeight > list.clientHeight,
      inSight: rows.filter((row) => row.top >= box.top - 1 && row.bottom <= box.bottom + 1).length,
    };
  });
  // It scrolls, and shows at least five rewards whole.
  expect(measured.scrolls).toBe(true);
  expect(measured.inSight).toBeGreaterThanOrEqual(5);
  // The list fills its card to the end.
  expect(measured.listBottom).toBeCloseTo(measured.cardBottom, 0);
  if (measured.side) expect(measured.card).toBeCloseTo(measured.stops, 0);
  else expect(measured.list).toBeCloseTo(measured.room, 0);

  // The last reward is reached by scrolling the list, and opens there.
  const last = rewards.getByRole("button", { name: "Bonusrit Nog geen pas" });
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(rewards.getByText("Deze beloning hoort bij een pas, en je hebt nog geen pas in Turfer.").last()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test("shows the payback of the pass with the figures of the artefact", async ({ page }) => {
  const errors = errorsOf(page);
  // The first twelve rides: the pass is paid back, as in golden.json.
  await playApi(page, { ...account, rides: goldenAccount.rides.slice(0, 12) });
  await page.goto("/app/payback");
  await expect(page.getByRole("heading", { level: 2, name: "Terugverdiend", exact: true })).toBeVisible();
  const view = golden.payback.basic.views[12];
  const euros = (value: number | null | undefined) => `€\u00a0${(value ?? 0).toFixed(2).replace(".", ",")}`;

  expect(await tilesOf(page)).toEqual([
    ["Ritten", "12 / 12"],
    ["Terugverdiend", euros(view?.valueEuros)],
    ["Prijs per rit", euros(view?.costPerRideEuros)],
    ["Dagen te gaan", "1"],
  ]);
  await expect(page.locator(".route-line__stop--done")).toHaveCount(12);
  expect(errors).toEqual([]);
});

// The bus as in the artefact (wish (e) of the UI review of 3.9a,
// Beslissingen 2026-12-31): it drives on from the stop of the last visit,
// and each stop on the way pops; nothing moves for less motion.
for (const motion of ["no-preference", "reduce"] as const) {
  test(`drives the bus on from the last visit, with motion: ${motion}`, async ({ page }) => {
    const errors = errorsOf(page);
    await page.emulateMedia({ reducedMotion: motion });
    // What the bus did, noted as it happens: each stretch it drove, and each
    // stop that popped, in their order.
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as { busSeen?: string[] }).busSeen = seen;
      new MutationObserver((changes) => {
        for (const change of changes) {
          const target = change.target;
          if (!(target instanceof HTMLElement)) continue;
          if (target.classList.contains("route-line__bus--driving")) seen.push(`drive ${getComputedStyle(target).animationName}`);
          const stop = `pop ${target.querySelector(".route-line__dot")?.textContent ?? ""}`;
          if (target.classList.contains("route-line__stop--pop") && !seen.includes(stop)) seen.push(stop);
        }
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ["class"] });
    });
    const api = await playApi(page, { ...account, rides: structuredClone(account.rides.slice(0, 6)) });
    await page.goto("/app/payback");
    await expect(page.locator(".route-line__stop--done")).toHaveCount(6);
    await expect(page.locator(".route-line__bus--driving")).toHaveCount(0);

    // Three rides come in on another device; the next visit drives on.
    api.state.rides.push(...structuredClone(account.rides.slice(6, 9)));
    await page.evaluate(() => document.fonts.ready);
    await page.reload();
    await expect(page.locator(".route-line__stop--done")).toHaveCount(9);
    const bus = page.locator(".route-line__bus");
    const seen = () => page.evaluate(() => ((window as { busSeen?: string[] }).busSeen ?? []).join(" | "));
    if (motion === "reduce") {
      await page.waitForTimeout(1200);
      expect(await seen()).toBe("");
      await expect(page.locator(".route-line__bus--driving, .route-line__stop--pop")).toHaveCount(0);
      expect(await bus.evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
      expect(await bus.locator("svg").evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
    } else {
      // Stop by stop, each stop popping as the bus reaches it, then still.
      await expect(page.locator(".route-line__stop--pop .route-line__dot")).toHaveText(["7", "8", "9"]);
      expect((await seen()).replace(/(drive route-line-hop \| )+/g, "drive | ")).toBe("drive | pop 7 | drive | pop 8 | drive | pop 9");
      await expect(page.locator(".route-line__bus--driving")).toHaveCount(0);
      expect(await bus.locator("svg").evaluate((element) => getComputedStyle(element).animationName)).toBe("route-line-rock");
    }
    // Wherever it drove, it ends over stop 9, inside the screen.
    await expect(bus).toBeVisible();
    const at = await page.evaluate(() => {
      const bus = document.querySelector(".route-line__bus")?.getBoundingClientRect();
      const dot = document.querySelectorAll(".route-line__dot")[8]?.getBoundingClientRect();
      return { bus: (bus?.left ?? 0) + (bus?.width ?? 0) / 2, dot: (dot?.left ?? 0) + (dot?.width ?? 0) / 2, right: bus?.right ?? Infinity, width: window.innerWidth };
    });
    expect(Math.abs(at.bus - at.dot)).toBeLessThanOrEqual(1);
    expect(at.right).toBeLessThanOrEqual(at.width);
    expect(errors).toEqual([]);
  });
}

test("reaches both screens from the rides, and back", async ({ page }) => {
  await playApi(page, account);
  await page.goto("/app/rides");
  await page.getByRole("link", { name: "Statistieken" }).click();
  await expect(page).toHaveURL(/\/app\/stats$/);
  await expect(page.getByRole("heading", { level: 1, name: "Statistieken" })).toBeVisible();
  await page.getByRole("link", { name: "Terug" }).click();
  await page.getByRole("link", { name: "Terugverdienen" }).click();
  await expect(page).toHaveURL(/\/app\/payback$/);
  await expect(page.getByRole("heading", { level: 1, name: "Terugverdienen" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Terugverdienen" })).toBeVisible();
});

for (const [name, address, ready] of [
  ["the statistics", "/app/stats", "Beloningen"],
  ["the payback", "/app/payback", "Dagen te gaan"],
] as const) {
  test(`fits the screen, upright and sideways: ${name}`, async ({ page }) => {
    const errors = errorsOf(page);
    await playApi(page, account);
    await page.goto(address);
    await expect(page.getByText(ready, { exact: true }).first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const layout = await page.evaluate(() => {
      const box = (selector: string) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`No ${selector}`);
        return element.getBoundingClientRect();
      };
      const shown = [...document.querySelectorAll("main dt, main dd, main li, main p, main a, main button, main h2, .route-line__bus")]
        .map((element) => element.getBoundingClientRect())
        .filter((rect) => rect.width > 0);
      return {
        width: window.innerWidth,
        height: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        title: box("h1").height,
        left: Math.min(...shown.map((rect) => rect.left)),
        right: Math.max(...shown.map((rect) => rect.right)),
      };
    });

    // Nothing sticks out to the side, not even the bus at the end of a row.
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
    expect(layout.left).toBeGreaterThanOrEqual(0);
    expect(layout.right).toBeLessThanOrEqual(layout.width);
    expect(layout.title).toBeLessThanOrEqual(layout.height / 3);
    await expect(page.getByRole("banner")).toBeInViewport();
    const end = await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      const footnote = document.querySelector("footer")?.getBoundingClientRect();
      return { top: footnote?.top ?? -1, bottom: footnote?.bottom ?? Infinity, height: window.innerHeight };
    });
    expect(end.top).toBeGreaterThanOrEqual(0);
    expect(end.bottom).toBeLessThanOrEqual(end.height + 1);
    expect(errors).toEqual([]);
  });
}

// One space between all blocks, so that every edge lines up: between two
// tiles, between the tiles and the cards, and between the cards. Four tiles
// on a wide screen end where the two cards under them do. Every block has
// the same corner.
test("lines up the tiles and the cards, with one space between them", async ({ page }) => {
  await playApi(page, account);
  await page.goto("/app/stats");
  await expect(page.getByText("Beloningen", { exact: true }).first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const measured = await page.evaluate(() => {
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top + scrollY, bottom: rect.bottom + scrollY };
    };
    const corner = (element: Element) => getComputedStyle(element).borderTopLeftRadius;
    const tiles = [...document.querySelectorAll("main .tile")];
    const cards = [...document.querySelectorAll("main .card")];
    return { low: innerHeight <= 480, tiles: tiles.map(box), cards: cards.map(box), corners: [...tiles, ...cards].map(corner) };
  });

  const space = measured.low ? 8 : 16;
  const { tiles, cards } = measured;
  const spaces: number[] = [];
  // Side by side: the space from one to the next in the same row. Under each
  // other: from the lowest of a row to the next row.
  const between = (blocks: typeof tiles) => {
    const rows = [...new Set(blocks.map((block) => block.top))].sort((a, b) => a - b);
    for (const [at, top] of rows.entries()) {
      const row = blocks.filter((block) => block.top === top).sort((a, b) => a.left - b.left);
      row.slice(1).forEach((block, index) => spaces.push(block.left - (row[index]?.right ?? 0)));
      const next = rows[at + 1];
      if (next !== undefined) spaces.push(next - Math.max(...row.map((block) => block.bottom)));
    }
    return rows;
  };
  between(tiles);
  const cardRows = between(cards);
  spaces.push((cardRows[0] ?? 0) - Math.max(...tiles.map((block) => block.bottom)));

  expect(spaces.length).toBeGreaterThan(4);
  for (const measuredSpace of spaces) expect(measuredSpace).toBeCloseTo(space, 0);
  // Four tiles over two cards: the middle edges meet.
  const [first, second] = cards;
  const fourAcross = tiles.filter((block) => block.top === tiles[0]?.top).sort((a, b) => a.left - b.left);
  if (fourAcross.length === 4 && first && second && first.top === second.top) {
    expect(fourAcross[1]?.right).toBeCloseTo(first.right, 0);
    expect(fourAcross[2]?.left).toBeCloseTo(second.left, 0);
  }
  expect(new Set(measured.corners)).toEqual(new Set(["20px"]));
});

// For the eye: both screens in each theme, kept with the test results.
for (const theme of ["light", "dark", "oled"] as const) {
  for (const [name, address, ready] of [
    ["stats", "/app/stats", "Beloningen"],
    ["payback", "/app/payback", "Dagen te gaan"],
  ] as const) {
    test(`shows ${name} in the ${theme} theme`, async ({ page }, testInfo) => {
      const errors = errorsOf(page);
      await playApi(page, { ...account, me: { locale: "nl", theme, share_dashboard: false, version: 1 } });
      await page.goto(address);
      await expect(page.getByText(ready, { exact: true }).first()).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.evaluate(() => document.fonts.ready);
      expect(errors).toEqual([]);

      const picture = testInfo.outputPath(`${name}-${theme}.png`);
      await page.screenshot({ path: picture, fullPage: true, caret: "initial" });
      await testInfo.attach(`${name}-${theme}`, { path: picture, contentType: "image/png" });
    });
  }
}

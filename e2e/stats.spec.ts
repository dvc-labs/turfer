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
// stop; the rewards as badges side by side, whose text shows on a tap.
test("ranks the stops visited most, and shows what a reward means on a tap", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, account);
  await page.goto("/app/stats");
  const visited = page.getByRole("list", { name: "Meest bezochte haltes" });
  await expect(visited.getByRole("listitem")).toHaveCount(golden.statistics.topStops.length);
  const first = golden.statistics.topStops[0];
  await expect(visited.getByRole("listitem").first()).toHaveText(`1${String(first?.name)}${String(first?.visits)}×`);

  const rewards = page.getByRole("list", { name: "Beloningen" });
  const firstReward = rewards.getByRole("button", { name: "Eerste halte" });
  await expect(firstReward).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("Je eerste rit")).toHaveCount(0);
  await firstReward.click();
  await expect(firstReward).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".badge-shelf__detail")).toHaveText("Eerste halte: Je eerste rit");
  await rewards.getByRole("button", { name: "Vijf ritten" }).click();
  await expect(page.locator(".badge-shelf__detail")).toHaveText("Vijf ritten: 5 ritten");
  // The keyboard reaches a badge as any button: Enter on the open one
  // closes it. (Safari gives a button no focus on a click, so it is put on
  // the button, as Tab would.)
  await rewards.getByRole("button", { name: "Vijf ritten" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".badge-shelf__detail")).toHaveText("");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await visited.getByRole("link", { name: String(first?.name) }).click();
  await expect(page).toHaveURL(/\/app\/stops\/stop\?id=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(String(first?.name));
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

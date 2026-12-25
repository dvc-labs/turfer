// Export and import in a real browser, on every device: the account's file
// saved as a download, and a file of another account imported after its
// preview, with the ride at a taken departure replaced as chosen. The page,
// its files and its headers come from the real server, so no error may
// show, also none from the Content Security Policy; the API is played per
// test (e2e/played.ts).
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, test } from "./test.ts";
import { network, rideOf, today } from "../tests/web/invented.ts";
import { playedId } from "../tests/web/played-api.ts";
import { errorsOf, playApi } from "./played.ts";

// A file of another account: the same network under other ids, a ride at
// the departure the account has, and a ride of its own.
function theirFile() {
  const id = (n: number) => playedId(600 + n);
  const ride = (n: number, values: Record<string, unknown>) => ({
    id: id(n),
    service_date: today,
    line_id: id(1),
    route_id: null,
    from_stop_id: id(11),
    to_stop_id: id(12),
    planned_departure: "07:42",
    planned_arrival: "07:51",
    departure_delay_min: null,
    arrival_delay_min: null,
    distance_m: 2100,
    distance_source: "manual",
    detour: false,
    vehicle_number: null,
    wallet_item_id: null,
    note: null,
    note_unreadable: false,
    ...values,
  });
  return {
    format: "turfer",
    version: 1,
    lines: [{ id: id(1), public_number: "3", mode: "bus", color: null }],
    stops: [
      { id: id(11), name: "Teststad Station", municipality: null },
      { id: id(12), name: "Teststad Markt", municipality: null },
    ],
    routes: [],
    segments: [],
    wallet: [],
    rides: [ride(20, { note: "Uit het bestand" }), ride(21, { planned_departure: "17:05", from_stop_id: id(12), to_stop_id: id(11) })],
  };
}

const pick = (page: Page, content: unknown) =>
  page.locator("input[type=file]").setInputFiles({ name: "turfer-export.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(content)) });
const preview = (page: Page) => page.getByRole("list", { name: "Wat er gebeurt" }).locator(".list-row__title");

test("saves the account's file, and imports another after its preview, keeping the ride chosen", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, { ...network, rides: [rideOf(1, { note: "Mijn rit" })] });
  await page.goto("/app/rides");
  await page.getByRole("link", { name: "Export en import" }).click();
  await expect(page).toHaveURL(/\/app\/export$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Export en import");

  const saving = page.waitForEvent("download");
  await page.getByRole("button", { name: "Bestand bewaren" }).click();
  const download = await saving;
  expect(download.suggestedFilename()).toBe(`turfer-export-${today}.json`);
  const saved = JSON.parse(await readFile(await download.path(), "utf8")) as { format: string; rides: { note: string | null }[] };
  expect(saved.format).toBe("turfer");
  expect(saved.rides.map((ride) => ride.note)).toEqual(["Mijn rit"]);
  await expect(page.getByRole("status").filter({ hasText: "Je bestand is gemaakt" })).toBeVisible();
  // On a small phone held sideways the message lies over the next button.
  await page.getByRole("button", { name: "Sluiten" }).click();

  // Through the button the visitor sees: the browser opens its own window to
  // pick a file.
  const choosing = page.waitForEvent("filechooser");
  await page.getByText("Kies een bestand", { exact: true }).click();
  const chooser = await choosing;
  await chooser.setFiles({ name: "turfer-export.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(theirFile())) });
  await expect(preview(page)).toHaveText(["1 rit komt erbij", "1 rit valt op een vertrekuur waar je al een andere rit hebt: kies welke je behoudt"]);
  await expect(page.getByRole("heading", { name: "21 december 2026 om 07:42" })).toBeVisible();
  await expect(page.getByText("07:42 tot 07:51 · 9 min · 2,1 km · Uit het bestand")).toBeVisible();
  expect(api.writes()).toEqual(["POST /v1/import/preview"]);
  // A ride of the file that replaces one's own: the choice and the main
  // action turn red, in the colour of danger.
  const main = page.getByRole("button", { name: "Importeren" });
  await expect(main).toHaveClass(/button--primary/);
  await page.getByText("Uit het bestand", { exact: true }).click();
  await expect(main).toHaveClass(/button--danger/);
  const red = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--error").trim());
  const chosen = page.locator(".choice-group__option--danger label");
  expect(await chosen.evaluate((label) => getComputedStyle(label).backgroundColor)).toBe(await page.evaluate((colour) => {
    const probe = document.createElement("span");
    probe.style.color = colour;
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, red));
  await main.click();

  await expect(page).toHaveURL(/\/app\/rides$/);
  await expect(page.getByRole("status").filter({ hasText: "Ingelezen: 1 rit erbij, 1 rit vervangen." })).toBeVisible();
  expect(api.state.rides.find((ride) => ride.id === rideOf(1).id)?.note).toBe("Uit het bestand");
  expect(api.state.rides).toHaveLength(2);
  expect(errors).toEqual([]);
});

test("says plainly that a file is no export of Turfer, and sends nothing", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, network);
  await page.goto("/app/export");
  await pick(page, { app: "another-app", v: 2, rides: [] });

  await expect(page.getByRole("alert").filter({ hasText: "Dit bestand is geen export van Turfer. Er is niets ingelezen." })).toBeVisible();
  expect(api.writes()).toEqual([]);
  await expect(page.getByRole("button", { name: "Importeren" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Upright and sideways, with a preview that has a ride to choose: nothing
// sticks out at the side, and nothing that counts falls off the screen.
test("fits the screen, upright and sideways, with a preview", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, { ...network, rides: [rideOf(1, { note: "Mijn rit" })] });
  await page.goto("/app/export");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await pick(page, theirFile());
  await expect(page.getByRole("button", { name: "Importeren" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const layout = await page.evaluate(() => {
    const controls = [...document.querySelectorAll("main input:not(.visually-hidden):not([type=hidden]), main button, main a, main label, main p")]
      .map((control) => control.getBoundingClientRect())
      .filter((rect) => rect.width > 0);
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      title: document.querySelector("h1")?.getBoundingClientRect().height ?? Infinity,
      left: Math.min(...controls.map((rect) => rect.left)),
      right: Math.max(...controls.map((rect) => rect.right)),
    };
  });
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
  expect(layout.left).toBeGreaterThanOrEqual(0);
  expect(layout.right).toBeLessThanOrEqual(layout.width);
  expect(layout.title).toBeLessThanOrEqual(layout.height / 3);
  await expect(page.getByRole("banner")).toBeInViewport();
  await page.getByRole("button", { name: "Importeren" }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "Importeren" })).toBeInViewport();
  const end = await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const footnote = document.querySelector("footer")?.getBoundingClientRect();
    return { top: footnote?.top ?? -1, bottom: footnote?.bottom ?? Infinity, height: window.innerHeight };
  });
  expect(end.top).toBeGreaterThanOrEqual(0);
  expect(end.bottom).toBeLessThanOrEqual(end.height + 1);
  expect(errors).toEqual([]);
});

// For the eye: the screen with a preview in each theme, kept with the test
// results. The picture is the last step, after the check that the page gave
// no error.
for (const theme of ["light", "dark", "oled"] as const) {
  test(`shows export and import in the ${theme} theme`, async ({ page }, info) => {
    const errors = errorsOf(page);
    await playApi(page, { ...network, rides: [rideOf(1, { note: "Mijn rit" })], me: { locale: "nl", theme, share_dashboard: false, version: 1 } });
    await page.goto("/app/export");
    await pick(page, theirFile());
    await expect(page.getByRole("button", { name: "Importeren" })).toBeVisible();
    await page.getByText("Uit het bestand", { exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.evaluate(() => document.fonts.ready);
    expect(errors).toEqual([]);
    await page.screenshot({ path: info.outputPath(`export-${theme}.png`), fullPage: true });
  });
}

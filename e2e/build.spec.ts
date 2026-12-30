// A tab that was open during a rollout runs the code it loaded. Once an
// answer names another build than its page, it says so in a message that
// stays, and the next screen loads the page anew, with the new build
// (apps/web/src/build.ts). In a real browser, on every device: the page and
// its files come from the real server, the API is played (e2e/played.ts),
// and one list of changes comes from "another build".
import type { Page } from "@playwright/test";
import { buildHeader } from "@turfer/core";
import { expect, test } from "./test.ts";
import { errorsOf, playApi } from "./played.ts";
import type { PlayedAnswer } from "../tests/web/played-api.ts";
import { network, stops } from "../tests/web/invented.ts";

const other = "0190c8a0-0000-4000-8000-0000000000ff";
const message = "Turfer is intussen bijgewerkt. Herlaad de pagina om verder te gaan.";

// A mark in this page's memory: gone once the page loads anew.
const mark = (page: Page) => page.evaluate(() => Object.assign(window, { turferMark: "this load" }));
const marked = (page: Page) => page.evaluate(() => (window as unknown as { turferMark?: string }).turferMark ?? null);

test("goes to the next screen within the page while the build is the same", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page);
  await page.goto("/app/rides");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ritten");
  await mark(page);

  await page.locator(".page-action").getByRole("link", { name: "Nieuwe rit" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nieuwe rit");
  expect(await marked(page)).toBe("this load");
  await expect(page.getByText(message)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("says once that Turfer was updated, and loads the page anew for the next screen", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page);
  // Registered last, so it answers first: the list of changes of a newer build.
  await page.route("**/v1/changes**", async (route) => {
    const { pathname, search } = new URL(route.request().url());
    const answer = api.handle({ method: "GET", url: `${pathname}${search}` }) as PlayedAnswer;
    await route.fulfill({ status: answer.status, json: answer.body, headers: { [buildHeader]: other } });
  });
  await page.goto("/app/rides");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ritten");

  await expect(page.getByText(message)).toBeVisible();
  await expect(page.getByRole("button", { name: "Herlaad" })).toBeVisible();
  await mark(page);
  await page.locator(".page-action").getByRole("link", { name: "Nieuwe rit" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nieuwe rit");
  await expect(page).toHaveURL(/\/app\/rides\/new$/);
  expect(await marked(page)).toBeNull();
  expect(errors).toEqual([]);
});

// The new load is the step the link takes, with its way back: Back and
// Annuleren of a ride started at a stop still go to that stop, and so does
// the back button of the browser.
test("keeps the way back over the new load", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, network);
  await page.route("**/v1/changes**", async (route) => {
    const { pathname, search } = new URL(route.request().url());
    const answer = api.handle({ method: "GET", url: `${pathname}${search}` }) as PlayedAnswer;
    await route.fulfill({ status: answer.status, json: answer.body, headers: { [buildHeader]: other } });
  });
  const title = page.getByRole("heading", { level: 1 });
  const stop = `/app/stops/stop?id=${stops.station.id}`;
  await page.goto(stop);
  await expect(title).toHaveText("Teststad Station");
  await expect(page.getByText(message)).toBeVisible();
  await mark(page);

  await page.getByRole("link", { name: "Nieuwe rit vanaf hier" }).click();
  await expect(title).toHaveText("Nieuwe rit");
  expect(await marked(page)).toBeNull();
  await expect(page.getByRole("link", { name: "Terug" })).toHaveAttribute("href", stop);
  await expect(page.getByRole("link", { name: "Annuleren" })).toHaveAttribute("href", stop);

  await page.evaluate(() => document.fonts.ready);
  await page.goBack();
  await expect(title).toHaveText("Teststad Station");
  expect(errors).toEqual([]);
});

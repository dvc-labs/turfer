// Safari on the Mac does not know Temporal yet, and the calendar of the ride
// form needs it as soon as the script loads: without it every page stayed
// empty there. The page now loads a polyfill first where the browser has no
// Temporal of its own, and nowhere else. A project says whether its pages
// keep the Temporal of the browser (e2e/test.ts): desktop Safari and the
// smallest iPhone open without it, the other browsers and phones with it.
import { errorsOf } from "./played.ts";
import { expect, test } from "./test.ts";

const polyfill = /^\/assets\/temporal-polyfill-[\w-]+\.js$/;
const app = /^\/assets\/main-[\w-]+\.js$/;

test("loads the polyfill of Temporal only where the browser has none", async ({ page, ownTemporal }) => {
  const errors = errorsOf(page);
  const scripts: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "script") scripts.push(new URL(request.url()).pathname);
  });

  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Turfer");
  expect(await page.evaluate(() => typeof Temporal.Now.instant)).toBe("function");
  // A browser that keeps its own Temporal and asks for the polyfill all the
  // same has lost it: then this fails, and the project is no proof any more.
  expect(scripts.some((path) => polyfill.test(path)), scripts.join(", ")).toBe(!ownTemporal);
  expect(errors).toEqual([]);
});

// The page names the file of the app in its head, so that a browser fetches
// it beside the small entry and not only after that has run. Read from the
// page as the server sent it: the entry adds such a line itself once it runs,
// which is too late to help. The app is fetched once: what the page announced
// is what the entry then starts.
test("fetches the app that the page announced, once", async ({ page }) => {
  const scripts: string[] = [];
  page.on("request", (request) => scripts.push(new URL(request.url()).pathname));

  const sent = (await (await page.goto("/"))?.text()) ?? "";

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Turfer");
  const announced = [...sent.matchAll(/<link rel="modulepreload"[^>]*href="([^"]+)"/g)].map(([, href = ""]) => href);
  expect(announced).toHaveLength(1);
  expect(announced[0]).toMatch(app);
  expect(scripts.filter((path) => app.test(path))).toHaveLength(1);
});

// Safari on the Mac does not know Temporal yet, and the calendar of the ride
// form needs it as soon as the script loads: without it every page stayed
// empty there. The page now loads a polyfill first where the browser has no
// Temporal of its own, and nowhere else. e2e/test.ts opens WebKit without it.
import { errorsOf } from "./played.ts";
import { expect, test } from "./test.ts";

const polyfill = /^\/assets\/temporal-polyfill-[\w-]+\.js$/;

test("loads the polyfill of Temporal only where the browser has none", async ({ page, browserName }) => {
  const errors = errorsOf(page);
  const scripts: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "script") scripts.push(new URL(request.url()).pathname);
  });

  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Turfer");
  expect(await page.evaluate(() => typeof Temporal.Now.instant)).toBe("function");
  expect(scripts.some((path) => polyfill.test(path)), scripts.join(", ")).toBe(browserName === "webkit");
  expect(errors).toEqual([]);
});

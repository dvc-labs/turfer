// The API of Turfer, played for a page in a real browser. A real session
// needs Google, and registration lets one account in: nine devices at once
// would share its rides. So each test gets a Turfer of its own, kept in
// memory by tests/web/played-api.ts, which checks what the page sends with
// the schemas of the server and follows its rules for rides. The page, its
// files and its headers still come from the real server.
import type { Page } from "@playwright/test";
import { today } from "../tests/web/invented.ts";
import { type PlayedApi, type PlayedOptions, playedApi } from "../tests/web/played-api.ts";

// The time every test runs at, in Brussels: 08:15 on the day of the played
// API, the day of the tests of the rides unless a test names another.
export async function playApi(page: Page, options: Partial<PlayedOptions> = {}): Promise<PlayedApi> {
  const api = playedApi({ today, ...options });
  // The page reads the day from Date.now(); timers run on as they do.
  await page.clock.setFixedTime(new Date(`${options.today ?? today}T08:15:00+01:00`));
  await page.route("**/v1/**", async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    const body = request.postData();
    const played = { method: request.method(), url: `${pathname}${search}`, ...(body ? { body: JSON.parse(body) as unknown } : {}) };
    await api.hooks.wait?.(played);
    const answer = api.handle(played);
    // Done on the server, with its answer still to come, as in playedFetch.
    await api.hooks.answered?.(played);
    if (answer === "offline") await route.abort("connectionfailed");
    else if (answer.html) await route.fulfill({ status: answer.status, contentType: "text/html", body: String(answer.body) });
    else await route.fulfill({ status: answer.status, json: answer.body });
  });
  return api;
}

// Every error of the page: in the console, also from the Content Security
// Policy, and thrown. A request that a test lets fail on purpose is written
// to the console by the browser itself; the test names that line.
export function errorsOf(page: Page, expected: RegExp[] = []): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !expected.some((line) => line.test(message.text()))) errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

// Two tabs of one browser. They share one session, so a tab that signs in
// changes who both are, while the other still holds the data of the account
// it loaded for (apps/web/src/other-tabs.ts). That tab loads again: once
// when the other starts its sign-in, and once more when the other is back.
// Each tab has a played API of its own here; what counts is that the old tab
// starts over and sends nothing of what it held.
import type { Page } from "@playwright/test";
import { network } from "../tests/web/invented.ts";
import { errorsOf, playApi } from "./played.ts";
import { expect, test } from "./test.ts";

const field = (page: Page, label: string) => page.locator("input").and(page.getByLabel(label, { exact: true }));
// A page that loads again while a font is still on its way writes that to
// the console in Firefox.
const lettersLoaded = (page: Page) => page.evaluate(() => document.fonts.ready.then(() => undefined));

test("starts a tab over when another tab signs in, and sends nothing of what it held", async ({ page, context, baseURL }) => {
  const errors = errorsOf(page);
  const own = new URL(baseURL ?? "").origin;
  const mine = await playApi(page, network);
  const loads = () => mine.calls.filter((call) => call.url === "/v1/changes?since=0").length;
  await page.goto("/app/rides/new");
  await field(page, "Lijn").fill("44");
  await field(page, "Van (halte)").fill("Nieuwstad Plein");
  await expect(field(page, "Lijn")).toHaveValue("44");
  await lettersLoaded(page);
  expect(loads()).toBe(1);

  // The other tab: nobody is signed in there, as after signing out.
  const other = await context.newPage();
  const otherErrors = errorsOf(other);
  await other.route(
    (url) => url.origin !== own,
    (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Elsewhere</title>" }),
  );
  const theirs = await playApi(other, { signedIn: false });
  await other.goto("/app");
  await other.getByRole("button", { name: "Aanmelden met Google" }).click();
  await other.waitForURL((url) => url.origin !== own);

  // The first tab heard it, and loaded again: the form is empty, and what
  // was typed went nowhere.
  await expect.poll(loads).toBe(2);
  await expect(field(page, "Lijn")).toHaveValue("");
  expect(mine.writes()).toEqual([]);
  await lettersLoaded(page);

  // The other tab comes back signed in: the first one loads once more, for
  // whoever is signed in now.
  theirs.state.signedIn = true;
  await other.goto(theirs.state.returnTo ?? "");
  await expect(other.getByRole("heading", { level: 1 })).toHaveText("Ritten");
  await expect.poll(loads).toBe(3);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nieuwe rit");
  expect(mine.writes()).toEqual([]);
  expect(theirs.writes().filter((write) => !write.includes("/v1/auth/"))).toEqual([]);

  // And then stays: a tab that only loads says nothing to the others.
  await lettersLoaded(page);
  await lettersLoaded(other);
  await other.reload();
  await expect(other.getByRole("heading", { level: 1 })).toHaveText("Ritten");
  await lettersLoaded(other);
  expect(loads()).toBe(3);
  expect(errors).toEqual([]);
  expect(otherErrors).toEqual([]);
});

// A tab in the background loads again only when someone looks at it. Until
// then it is the old page, with what it held; what it sends goes nowhere:
// the page answers it itself, as the API does to nobody. The test keeps the
// tab in the background by what the document says of itself.
test("sends no ride from a tab in the background after another tab signed in, and loads again once it is on show", async ({ page, context, baseURL }) => {
  // The browser writes the answer the page gave itself to the console, where it does at all.
  const errors = errorsOf(page, [/Failed to load resource/i, /\/v1\//]);
  const own = new URL(baseURL ?? "").origin;
  await page.addInitScript(() => {
    let hidden = true;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    document.addEventListener("turfer-test-show", () => {
      hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
    });
  });
  const mine = await playApi(page, network);
  const loads = () => mine.calls.filter((call) => call.url === "/v1/changes?since=0").length;
  await page.goto("/app/rides/new");
  await field(page, "Lijn").fill("44");
  await field(page, "Van (halte)").fill("Nieuwstad Plein");
  await field(page, "Naar (halte)").fill("Nieuwstad Brug");
  await field(page, "Gepland vertrek").fill("742");
  await lettersLoaded(page);

  const other = await context.newPage();
  await other.route(
    (url) => url.origin !== own,
    (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Elsewhere</title>" }),
  );
  await playApi(other, { signedIn: false });
  await other.goto("/app");
  await other.getByRole("button", { name: "Aanmelden met Google" }).click();
  await other.waitForURL((url) => url.origin !== own);

  // Still the old page: nothing loaded again.
  await page.getByRole("button", { name: "Rit opslaan" }).click();
  // The form says it above its buttons, and a message that stays offers to
  // sign in again (step 3.9b).
  await expect(page.getByRole("alert").filter({ hasText: "De rit is niet bewaard: je bent niet meer aangemeld" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Wat je invulde, blijft hier staan" }).getByRole("button", { name: "Opnieuw aanmelden" })).toBeVisible();
  await expect(field(page, "Lijn")).toHaveValue("44");
  expect(mine.writes()).toEqual([]);
  expect(loads()).toBe(1);

  await page.evaluate(() => document.dispatchEvent(new Event("turfer-test-show")));
  await expect.poll(loads).toBe(2);
  await expect(field(page, "Lijn")).toHaveValue("");
  expect(mine.writes()).toEqual([]);
  await lettersLoaded(page);
  expect(errors).toEqual([]);
});

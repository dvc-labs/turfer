// The addresses of the app in a real browser, against the real server: every
// screen has its own address under /app, a reload shows the same screen, and
// an address with nothing shows the not-found screen, without a single error,
// also none from the Content Security Policy. Nobody is signed in here: the
// screens of the rides then show sign-in at their own address
// (e2e/rides.spec.ts has them for someone who is signed in).
import type { Page } from "@playwright/test";
import { openMenu } from "./menu.ts";
import { playApi } from "./played.ts";
import { expect, test } from "./test.ts";

// Every error in the console, but the one Chromium writes for a page that
// came with 404, when that is the point: only for that address, and only
// that line.
const errorsOf = (page: Page, notFound?: string) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const pageWith404 =
      notFound !== undefined &&
      message.location().url === notFound &&
      message.text() === "Failed to load resource: the server responded with a status of 404 (Not Found)";
    if (!pageWith404) errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
};

const signInShown = async (page: Page) => {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Turfer");
  await expect(page.getByRole("button", { name: "Aanmelden met Google" })).toBeVisible();
};

const notFoundShown = async (page: Page) => {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Niet gevonden");
  await expect(page.getByText("Dit adres bestaat niet in Turfer.")).toBeVisible();
  await expect(page).toHaveTitle("Turfer · niet gevonden");
};

test("shows the same screen after a reload", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto("/app");
  await signInShown(page);
  await page.reload();
  await signInShown(page);

  await page.goto("/app/does-not-exist");
  await notFoundShown(page);
  await page.reload();
  await notFoundShown(page);
  expect(errors).toEqual([]);
});

// The real server knows nobody here. A screen of the rides then offers to
// sign in, at the address that was asked for, and asks the server for no ride.
for (const address of ["/app/rides", "/app/rides/new", "/app/rides/edit?id=0190c8a0-0000-7000-8000-000000000101"]) {
  test(`offers to sign in at ${address} when nobody is signed in`, async ({ page }) => {
    const errors = errorsOf(page);
    const asked: string[] = [];
    page.on("request", (request) => asked.push(new URL(request.url()).pathname));
    await page.goto(address);

    await signInShown(page);
    await expect(page).toHaveTitle("Turfer · aanmelden");
    expect(`${new URL(page.url()).pathname}${new URL(page.url()).search}`).toBe(address);
    expect(asked.filter((path) => path.startsWith("/v1/"))).toEqual(["/v1/session"]);
    expect(errors).toEqual([]);
  });
}

test("takes the slash off the end of an address", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto("/app/");

  expect(new URL(page.url()).pathname).toBe("/app");
  await signInShown(page);
  expect(errors).toEqual([]);
});

test("shows the not-found screen at an address under /app that the app does not know", async ({ page }) => {
  const errors = errorsOf(page);
  const response = await page.goto("/app/does-not-exist");

  expect(response?.status()).toBe(200);
  await notFoundShown(page);
  expect(new URL(page.url()).pathname).toBe("/app/does-not-exist");
  expect(errors).toEqual([]);
});

test("shows the not-found screen, with 404, at any other address that has nothing", async ({ page, baseURL }) => {
  const errors = errorsOf(page, `${baseURL ?? ""}/does-not-exist`);
  const response = await page.goto("/does-not-exist");

  expect(response?.status()).toBe(404);
  await notFoundShown(page);
  expect(errors).toEqual([]);
});

// The not-found screen under /app asks who is there, as every screen (A3 of
// the menu review of 3.9a): a visitor gets the link to sign in, a signed-in
// Turfer sign-out and the way to the rides, never sign-in itself.
test("offers whoever is there the way in that fits on the not-found screen", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto("/app/does-not-exist");
  await notFoundShown(page);
  await expect(page.getByRole("banner").getByRole("link", { name: "Aanmelden" })).toBeVisible();

  await playApi(page);
  // Firefox writes an error for a font still on its way when the page goes.
  await page.evaluate(() => document.fonts.ready);
  await page.reload();
  await notFoundShown(page);
  await expect(page.getByRole("banner").getByRole("link", { name: "Mijn ritten" })).toBeVisible();
  await openMenu(page);
  await expect(page.getByRole("banner").getByRole("button", { name: "Afmelden" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("leads from the not-found screen to the home page", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto("/app/does-not-exist");
  await page.getByRole("link", { name: "Naar de startpagina" }).click();

  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.getByText("Je ritten turven, op één plek.")).toBeVisible();
  expect(errors).toEqual([]);
});

test("follows the back and forward buttons of the browser", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto("/app");
  await signInShown(page);
  await page.goto("/app/does-not-exist");
  await notFoundShown(page);

  await page.goBack();
  await signInShown(page);
  await page.goForward();
  await notFoundShown(page);
  expect(errors).toEqual([]);
});

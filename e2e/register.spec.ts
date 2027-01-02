// The screen to register (/app/register, Beslissingen 2027-01-01) in a real
// browser, on every device of playwright.config.ts, upright and sideways:
// nothing sticks out, also with text at 200 %, the keyboard reaches every
// field in order, and a refusal is said in words while what was typed stays.
// The answers come from the played API (tests/web/played-api.ts), which
// follows the server; e2e/app.spec.ts sends one registration to the real
// server.
import type { Page } from "@playwright/test";
import { errorsOf, playApi } from "./played.ts";
import { expect, test } from "./test.ts";

// What sticks out of the screen to the side, if anything.
const sticking = (page: Page) =>
  page.evaluate((edge) => {
    const out = [...document.querySelectorAll("body *")].filter((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && (box.right > edge + 0.5 || box.left < -0.5);
    });
    return out.map((element) => `${element.tagName}.${element.className} ${(element.textContent ?? "").slice(0, 30)}`).slice(0, 3);
  }, page.viewportSize()?.width ?? 0);

// As a visitor fills it in: a box is ticked by its words, which Turfer draws
// in its place.
async function fillIn(page: Page) {
  await page.getByRole("textbox", { name: "E-mailadres" }).fill("invented.person@example.com");
  await page.getByLabel("Wachtwoord", { exact: true }).fill("a sentence of my own");
  for (const name of ["Ik ben 13 jaar of ouder.", "Ik ga akkoord met de gebruiksvoorwaarden."]) {
    await page.getByText(name, { exact: true }).click();
    await expect(page.getByRole("checkbox", { name })).toBeChecked();
  }
}

test("fits the screen, upright and sideways, with the main action and Google reached by scrolling", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, { signedIn: false });
  await page.goto("/app/register");
  await expect(page.getByRole("heading", { level: 1, name: "Registreren" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  expect(await sticking(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  // Sideways, the title must not eat the screen: at most a third of it.
  const title = await page.getByRole("heading", { level: 1 }).boundingBox();
  expect(title?.height ?? 0).toBeLessThanOrEqual((page.viewportSize()?.height ?? 0) / 3);
  // Every control can be brought into view, and then shows whole: the
  // choice of a language by its words, as its radio is drawn by Turfer.
  for (const control of [
    page.getByRole("textbox", { name: "E-mailadres" }),
    page.getByRole("button", { name: "Toon" }),
    page.locator("label", { hasText: "English" }),
    page.locator("label", { hasText: "Ik ga akkoord met de gebruiksvoorwaarden." }),
    page.getByRole("button", { name: "Registreren", exact: true }),
    page.getByRole("button", { name: "Registreren met Google" }),
  ]) {
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  expect(errors).toEqual([]);
});

test("fits the screen with text at 200 %", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, { signedIn: false });
  await page.goto("/app/register");
  await expect(page.getByRole("heading", { level: 1, name: "Registreren" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(await sticking(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  expect(errors).toEqual([]);
});

test("sends a signed-in Turfer on to the rides", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page);
  await page.goto("/app/register");
  await expect(page).toHaveURL(/\/app\/rides$/);
  await expect(page.getByRole("textbox", { name: "E-mailadres" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("says what comes next once the played server took the registration, with the language the browser speaks", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page, { signedIn: false });
  await page.goto("/app/register");
  await fillIn(page);
  await page.getByRole("button", { name: "Registreren", exact: true }).click();

  await expect(page.getByText("Je registratie is verstuurd.", { exact: false })).toBeVisible();
  const sent = api.calls.find((call) => call.url === "/v1/auth/sign-up/email");
  // The browsers of the tests speak English (en-US): prefilled, not chosen.
  expect(sent?.body).toEqual({ email: "invented.person@example.com", password: "a sentence of my own", locale: "en", accepted_terms: true, at_least_13: true });
  expect(errors).toEqual([]);
});

test("says a password from a breach at the field, keeps what was typed, and sends it again only when asked", async ({ page }) => {
  // Chromium writes every answer with 4xx to the console itself.
  const errors = errorsOf(page, [/status of 400/]);
  const api = await playApi(page, { signedIn: false, settings: { registration: "open" }, breached: ["a sentence of my own"] });
  await page.goto("/app/register");
  await fillIn(page);
  await page.getByRole("button", { name: "Registreren", exact: true }).click();

  const password = page.getByLabel("Wachtwoord", { exact: true });
  await expect(page.getByText("Dit wachtwoord staat in een bekend lek. Kies een ander.")).toBeVisible();
  await expect(password).toHaveAttribute("aria-invalid", "true");
  await expect(password).toHaveValue("a sentence of my own");
  await expect(page.getByRole("textbox", { name: "E-mailadres" })).toHaveValue("invented.person@example.com");
  await expect(page.getByRole("button", { name: "Registreren", exact: true })).toBeEnabled();
  expect(api.calls.filter((call) => call.url === "/v1/auth/sign-up/email")).toHaveLength(1);
  // Asked again, with another password: then it goes, once more.
  api.state.breached = [];
  await password.fill("a sentence of my own, again");
  await page.getByRole("button", { name: "Registreren", exact: true }).click();
  await expect(page.getByText("Je registratie is verstuurd.", { exact: false })).toBeVisible();
  expect(api.calls.filter((call) => call.url === "/v1/auth/sign-up/email")).toHaveLength(2);
  expect(errors).toEqual([]);
});

test("says it is not sure whether the registration arrived when no answer comes", async ({ page }) => {
  const errors = errorsOf(page, [/net::ERR|Failed to load resource|NetworkError|Load failed|network connection/i]);
  const api = await playApi(page, { signedIn: false });
  api.hooks.before = (request) => (request.url === "/v1/auth/sign-up/email" ? "offline" : undefined);
  await page.goto("/app/register");
  await fillIn(page);
  await page.getByRole("button", { name: "Registreren", exact: true }).click();

  await expect(page.getByRole("status").filter({ hasText: "Het is niet zeker of je registratie aankwam." })).toBeVisible();
  await expect(page.getByLabel("Wachtwoord", { exact: true })).toHaveValue("a sentence of my own");
  expect(errors).toEqual([]);
});

// Back from Google after the terms changed on the way (terms_changed): the
// message, and both boxes to tick again, on every device.
test("says that the terms changed while at Google, with both boxes to tick again", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, { signedIn: false });
  await page.goto("/app/register?error=terms_changed&error_description=terms_changed");

  await expect(page.getByRole("alert").filter({ hasText: "gewijzigd" })).toHaveText("De voorwaarden zijn intussen gewijzigd. Vink allebei opnieuw aan om te registreren.");
  for (const name of ["Ik ben 13 jaar of ouder.", "Ik ga akkoord met de gebruiksvoorwaarden."]) await expect(page.getByRole("checkbox", { name })).not.toBeChecked();
  expect(new URL(page.url()).search).toBe("");
  expect(await sticking(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("reaches every field with the keyboard, in the order of the page", async ({ page, browserName }) => {
  // Safari moves to buttons with Alt+Tab only, as set out of the box.
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await playApi(page, { signedIn: false });
  await page.goto("/app/register");
  await page.getByRole("textbox", { name: "E-mailadres" }).focus();
  const order: string[] = [];
  for (let step = 0; step < 9; step++) {
    order.push(await page.evaluate(() => {
      const active = document.activeElement;
      return active instanceof HTMLInputElement ? `${active.type}:${active.name}${active.type === "radio" ? `=${active.value}` : ""}` : (active?.textContent ?? "");
    }));
    await page.keyboard.press(tab);
  }
  expect(order.slice(0, 7)).toEqual(["email:email", "password:password", "Toon", "radio:locale=en", "checkbox:at-least-13", "checkbox:accepted-terms", "Registreren"]);
  expect(order[7]).toBe("Registreren met Google");
});

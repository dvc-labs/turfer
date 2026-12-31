// The coming-soon page in a real browser, served by the real server with its
// real headers: in the light and the dark theme, without a single error, also
// none from the Content Security Policy.
import type { Page } from "@playwright/test";
import { expect, test } from "./test.ts";
import { openMenu } from "./menu.ts";
import { playApi } from "./played.ts";

const errorsOf = (page: Page) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
};

const background = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

for (const [scheme, colour] of [
  ["light", "rgb(246, 243, 234)"],
  ["dark", "rgb(30, 34, 36)"],
] as const) {
  test(`opens in the ${scheme} theme of the system`, async ({ page }) => {
    const errors = errorsOf(page);
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/");

    await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
    await expect(page.locator("html")).toHaveAttribute("lang", "nl");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Turfer");
    // Flat and the same in both themes: dark letters on Turfer's yellow.
    expect(
      await page.getByRole("heading", { level: 1 }).evaluate((h1) => {
        const style = getComputedStyle(h1);
        return [style.color, style.backgroundColor];
      }),
    ).toEqual(["rgb(26, 29, 31)", "rgb(255, 216, 0)"]);
    // The theme is in the menu of the header, behind one button.
    await expect(page.getByRole("banner").getByRole("button", { name: "Menu" })).toBeVisible();
    await expect(page.getByText("Je ritten turven, op één plek.")).toBeVisible();
    await expect(page.getByRole("contentinfo")).toHaveText("© 2026 Turfer");
    expect(await background(page)).toBe(colour);
    expect(await page.evaluate(() => document.fonts.check('700 1em "Barlow Condensed"'))).toBe(true);
    expect(errors).toEqual([]);
  });
}

test("keeps a chosen theme, set before the page is drawn", async ({ page }) => {
  const errors = errorsOf(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");

  // A visitor opens the menu and clicks the label; the radio button itself
  // is hidden from sight.
  await openMenu(page);
  await page.getByText("Licht", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  // Read the theme as soon as the document exists, before the app's code runs.
  await page.addInitScript(() => {
    document.addEventListener("readystatechange", () => {
      if (document.readyState === "interactive") {
        (window as { firstTheme?: string | undefined }).firstTheme = document.documentElement.dataset["theme"];
      }
    });
  });
  await page.reload();
  expect(await page.evaluate(() => (window as { firstTheme?: string | undefined }).firstTheme)).toBe("light");
  await openMenu(page);
  await expect(page.getByRole("radio", { name: "Licht" })).toBeChecked();

  await page.getByText("Systeem", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  expect(errors).toEqual([]);
});

// Dark (OLED): a black background, for screens that switch black pixels
// off. Only ever a choice; the title stays the flat yellow block.
test("offers Dark (OLED) with a black background, and keeps it", async ({ page }) => {
  const errors = errorsOf(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");

  // A visitor opens the menu and clicks the label: the choice closes it.
  await openMenu(page);
  await page.getByRole("banner").locator("label", { hasText: "OLED" }).click();
  await openMenu(page);
  await expect(page.getByRole("radio", { name: "Donker (OLED)" })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "oled");
  expect(await background(page)).toBe("rgb(0, 0, 0)");
  expect(
    await page.getByRole("heading", { level: 1 }).evaluate((h1) => {
      const style = getComputedStyle(h1);
      return [style.color, style.backgroundColor];
    }),
  ).toEqual(["rgb(26, 29, 31)", "rgb(255, 216, 0)"]);

  // Set before the page is drawn, on the next visit too.
  await page.addInitScript(() => {
    document.addEventListener("readystatechange", () => {
      if (document.readyState === "interactive") {
        (window as { firstTheme?: string | undefined }).firstTheme = document.documentElement.dataset["theme"];
      }
    });
  });
  await page.reload();
  expect(await page.evaluate(() => (window as { firstTheme?: string | undefined }).firstTheme)).toBe("oled");
  expect(await background(page)).toBe("rgb(0, 0, 0)");
  await expect(page.getByRole("contentinfo")).toBeInViewport({ ratio: 1 });
  expect(errors).toEqual([]);
});

test("gives the backdrop of a dialog its colour", async ({ page }) => {
  await page.goto("/");
  const backdrop = await page.evaluate(() => {
    const dialog = document.createElement("dialog");
    dialog.className = "dialog";
    document.body.append(dialog);
    dialog.showModal();
    return getComputedStyle(dialog, "::backdrop").backgroundColor;
  });

  expect(backdrop).toBe("rgb(18, 21, 22)");
});

test("follows the system when it changes, while nothing is chosen", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.emulateMedia({ colorScheme: "light" });

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

// The menu of the header (wish (b) of 2026-12-30): one button with the icon
// of the theme, "Menu" and an arrow, that opens a panel of Turfer's own with
// the theme, inside the screen on every device. Beside it the way into the
// app (one step less to sign in, Beslissingen 2026-12-31): for a visitor
// only a link to the app, which shows the screen to sign in.
test("opens the menu with the pointer and the keyboard, inside the screen, and leads to sign-in beside it", async ({ page }) => {
  const errors = errorsOf(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const opener = page.getByRole("banner").getByRole("button", { name: "Menu" });
  const signIn = page.getByRole("banner").getByRole("link", { name: "Aanmelden" });
  await expect(opener).toHaveAttribute("aria-expanded", "false");
  await expect(opener.locator(".theme-icon--system")).toBeVisible();
  await expect(signIn).toHaveAttribute("href", "/app");

  await opener.click();
  await expect(opener).toHaveAttribute("aria-expanded", "true");
  const panel = page.locator(".menu__panel");
  const box = await panel.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  const height = page.viewportSize()?.height ?? 0;
  expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
  expect(box && box.y + box.height <= height).toBe(true);
  await expect(panel.getByRole("link")).toHaveCount(0);
  await expect(panel.getByRole("radio")).toHaveCount(4);

  // Escape closes it, and the keyboard is on its button again.
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(opener).toBeFocused();

  // With the keyboard: the arrows move through the themes and choose as
  // they go, the menu stays open; Enter closes it.
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  await panel.getByRole("radio", { name: "Systeem" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(panel).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(opener.locator(".theme-icon--light")).toBeVisible();

  await signIn.click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("button", { name: "Aanmelden met Google" })).toBeVisible();
  expect(errors).toEqual([]);
});

// The keyboard can leave the page itself, with Tab past the last thing on
// it. The menu stayed open then, out of reach of Escape (A1 of the menu
// review of 3.9a): once the keyboard is back in the page, it is closed.
test("closes the menu once the keyboard comes back from leaving the page", async ({ page, browserName }) => {
  const errors = errorsOf(page);
  await page.goto("/");
  await expect(page.getByRole("banner").getByRole("link", { name: "Aanmelden" })).toBeVisible();
  const opener = page.getByRole("banner").getByRole("button", { name: "Menu" });
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(opener).toHaveAttribute("aria-expanded", "true");
  // Safari moves the keyboard to links only with Alt.
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  // Through the menu, out of the page, and back in at its start.
  for (let step = 0; step < 6 && !(await page.evaluate(() => document.activeElement?.classList.contains("skip-link"))); step++) {
    await page.keyboard.press(tab);
  }
  await expect(page.locator(".skip-link")).toBeFocused();
  await expect(opener).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".menu__panel")).toBeHidden();
  expect(errors).toEqual([]);
});

// The home page is drawn again once it knows who is there. A menu opened in
// the meantime stays open, with the keyboard on the same choice (CodeRabbit
// on #108: it closed under the keyboard).
test("keeps the menu open, with the keyboard in it, when it learns who is there", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page);
  const answer = Promise.withResolvers<void>();
  api.hooks.wait = (request) => (request.url === "/v1/session" ? answer.promise : undefined);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const opener = page.getByRole("banner").getByRole("button", { name: "Menu" });
  await opener.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("radio", { name: "Systeem" }).focus();
  answer.resolve();

  await expect(page.getByRole("banner").getByRole("link", { name: "Mijn ritten" })).toBeVisible();
  await expect(opener).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("radio", { name: "Systeem" })).toBeFocused();
  expect(errors).toEqual([]);
});

// The choice the keyboard is on stays in sight inside the panel, which
// scrolls in itself, also once sign-out came above the themes: on an iPhone
// SE sideways Dark (OLED) stood mostly out of sight (CodeRabbit on #108).
test("keeps the choice the keyboard is on in sight in the menu, when it learns who is there", async ({ page }) => {
  const errors = errorsOf(page);
  const api = await playApi(page);
  const answer = Promise.withResolvers<void>();
  api.hooks.wait = (request) => (request.url === "/v1/session" ? answer.promise : undefined);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const opener = page.getByRole("banner").getByRole("button", { name: "Menu" });
  await opener.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("radio", { name: "Donker (OLED)" }).focus();
  answer.resolve();

  await expect(page.getByRole("banner").getByRole("button", { name: "Afmelden" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Donker (OLED)" })).toBeFocused();
  const shown = page.locator(".menu__panel label", { hasText: "OLED" });
  await expect(shown).toBeInViewport({ ratio: 1 });
  const inside = await page.evaluate(() => {
    const panel = document.querySelector(".menu__panel")?.getBoundingClientRect();
    const label = [...document.querySelectorAll(".menu__panel label")].find((each) => each.textContent?.includes("OLED"))?.getBoundingClientRect();
    return panel && label ? label.top >= panel.top - 0.5 && label.bottom <= panel.bottom + 0.5 : false;
  });
  expect(inside).toBe(true);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(errors).toEqual([]);
});

// For a visitor the home page asks only whether this browser is signed in,
// and nothing about any account.
test("asks only who is there, and keeps the place of the way in until it knows", async ({ page }) => {
  const errors = errorsOf(page);
  const asked: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/v1/")) asked.push(path);
  });
  await page.goto("/");

  await expect(page.getByRole("banner").getByRole("link", { name: "Aanmelden" })).toBeVisible();
  expect(asked).toEqual(["/v1/session"]);
  expect(errors).toEqual([]);
});

// One step less to sign in (Beslissingen 2026-12-31): a signed-in Turfer
// sees "Mijn ritten" on the home page, which goes straight to the rides,
// without the stop at /app.
test("offers a signed-in Turfer the way to the rides, straight there", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page);
  const pages: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "document") pages.push(new URL(request.url()).pathname);
  });
  await page.goto("/");
  const rides = page.getByRole("banner").getByRole("link", { name: "Mijn ritten" });
  await expect(rides).toHaveAttribute("href", "/app/rides");
  await expect(page.getByRole("banner").getByRole("link", { name: "Aanmelden" })).toHaveCount(0);
  await openMenu(page);
  await expect(page.getByRole("banner").getByRole("button", { name: "Afmelden" })).toBeVisible();
  await page.keyboard.press("Escape");

  await rides.click();
  await expect(page.getByRole("heading", { level: 1, name: "Ritten" })).toBeVisible();
  await expect(page).toHaveURL(/\/app\/rides$/);
  expect(pages).toEqual(["/", "/app/rides"]);
  await expect(page.getByRole("banner").getByRole("link", { name: "Mijn ritten" })).toHaveAttribute("aria-current", "page");
  expect(errors).toEqual([]);
});

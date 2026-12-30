// The coming-soon page in a real browser, served by the real server with its
// real headers: in the light and the dark theme, without a single error, also
// none from the Content Security Policy.
import type { Page } from "@playwright/test";
import { expect, test } from "./test.ts";
import { openMenu } from "./menu.ts";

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
// sign-in and the theme, inside the screen on every device. Sign-in is only
// a link to the app, which shows the screen to sign in.
test("opens the menu with the pointer and the keyboard, inside the screen, and leads to sign-in", async ({ page }) => {
  const errors = errorsOf(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const opener = page.getByRole("banner").getByRole("button", { name: "Menu" });
  await expect(opener).toHaveAttribute("aria-expanded", "false");
  await expect(opener.locator(".theme-icon--system")).toBeVisible();

  await opener.click();
  await expect(opener).toHaveAttribute("aria-expanded", "true");
  const panel = page.locator(".menu__panel");
  const box = await panel.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
  await expect(panel.getByRole("link", { name: "Aanmelden" })).toHaveAttribute("href", "/app");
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

  await opener.click();
  await panel.getByRole("link", { name: "Aanmelden" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("button", { name: "Aanmelden met Google" })).toBeVisible();
  expect(errors).toEqual([]);
});

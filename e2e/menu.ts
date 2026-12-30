// The menu of the header: sign-in or sign-out and the theme sit behind its
// button (wish (b) of 2026-12-30). A visitor opens it first.
import type { Page } from "@playwright/test";

export async function openMenu(page: Page): Promise<void> {
  const opener = page.getByRole("banner").getByRole("button", { name: "Menu" });
  if ((await opener.getAttribute("aria-expanded")) !== "true") await opener.click();
}

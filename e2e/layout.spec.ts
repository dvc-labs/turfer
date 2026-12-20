// Every page fits every screen it runs on: desktop, phones and the small
// iPhone SE, upright and turned sideways.
import { expect, test } from "@playwright/test";

// The coming-soon page, the page of the app, and the app with a message, its
// tallest state so far: the refusal of another Google account, and a failure.
for (const path of ["/", "/app", "/app?error=account_not_allowed", "/app?error=state_mismatch"]) {
  test(`fits the screen, upright and sideways, at ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const layout = await page.evaluate(() => {
      const box = (selector: string) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`No ${selector}`);
        return element.getBoundingClientRect();
      };
      return {
        width: window.innerWidth,
        height: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        title: box("h1").height,
        themeRight: box("header fieldset").right,
      };
    });

    // Nothing sticks out to the side, so nobody scrolls sideways.
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
    expect(layout.themeRight).toBeLessThanOrEqual(layout.width);
    // Sideways, the title must not eat the screen: at most a third of it.
    expect(layout.title).toBeLessThanOrEqual(layout.height / 3);
    // The whole page fits, so the footnote about De Lijn shows without scrolling.
    await expect(page.getByRole("contentinfo")).toBeInViewport({ ratio: 1 });
  });
}

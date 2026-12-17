// The page fits every screen it runs on: desktop, phones and the small
// iPhone SE, upright and turned sideways.
import { expect, test } from "@playwright/test";

test("fits the screen, upright and sideways", async ({ page }) => {
  await page.goto("/");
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
  // A short screen may scroll, but the footnote about De Lijn is there below.
  await page.getByRole("contentinfo").scrollIntoViewIfNeeded();
  await expect(page.getByRole("contentinfo")).toBeInViewport();
});

// Every page fits every screen it runs on: desktop, phones and the small
// iPhone SE, upright and turned sideways.
import { network, rideOf, stopOf } from "../tests/web/invented.ts";
import { errorsOf, playApi } from "./played.ts";
import { expect, test } from "./test.ts";

// The coming-soon page, the page of the app, the not-found screen under /app
// and elsewhere, and the app with a message that stays, its tallest state so
// far: the refusal of another Google account, and a failure.
// Sign-in as a screen of the rides shows it to someone who is not signed in
// is here too; the rides themselves are in e2e/rides.spec.ts.
for (const path of [
  "/",
  "/app",
  "/app/rides",
  "/app/rides/new",
  "/app/does-not-exist",
  "/does-not-exist",
  "/app?error=account_not_allowed",
  "/app?error=state_mismatch",
  // Back from Google without both yes: the message, and the part to
  // register open under the sign-in.
  "/app?error=terms_not_accepted",
]) {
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
        menuRight: box("header .menu__opener").right,
      };
    });

    // Nothing sticks out to the side, so nobody scrolls sideways.
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
    expect(layout.menuRight).toBeLessThanOrEqual(layout.width);
    // Sideways, the title must not eat the screen: at most a third of it.
    expect(layout.title).toBeLessThanOrEqual(layout.height / 3);
    if (!path.includes("error=")) {
      // The whole page fits, so the footnote shows without scrolling.
      await expect(page.getByRole("contentinfo")).toBeInViewport({ ratio: 1 });
      return;
    }
    // With a message that stays, the page may need a little scrolling on a
    // phone turned sideways: the message takes room at the end of the page,
    // so it lies over neither the main action nor the footnote.
    // The message: the form to register has a place for an alert of its
    // own, empty until it says something.
    await expect(page.getByRole("alert").filter({ hasText: /./ })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const ends = await page.evaluate(() => {
      const edge = (selector: string, side: "top" | "bottom") => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`No ${selector}`);
        return element.getBoundingClientRect()[side];
      };
      return {
        message: edge(".toast", "top"),
        messageEnd: edge(".toast", "bottom"),
        action: edge("main .button--primary", "bottom"),
        footnote: edge("footer", "bottom"),
        height: window.innerHeight,
      };
    });
    expect(ends.action).toBeLessThanOrEqual(ends.message);
    expect(ends.footnote).toBeLessThanOrEqual(ends.message + 0.5);
    expect(ends.messageEnd).toBeLessThanOrEqual(ends.height);
  });
}

// Text at 200 %, as with a larger text size in the browser (M3 of the UI
// review of 3.9a): on an iPhone SE the theme fell off the left of the
// header, titles such as Statistieken and Terugverdienen and a long stop
// name stuck out up to 445 px, and so did Volgende of the pager. Every
// screen of the app fits, with its menu open too, on every device.
const longStop = stopOf(9, "Gent Jubileumlaan (Verenigde-Natieslaan)");
const played = {
  ...network,
  stops: [...network.stops, longStop],
  rides: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => rideOf(n, { planned_departure: `0${String(n)}:10`, planned_arrival: `0${String(n)}:30`, to_stop_id: longStop.id })),
};
for (const path of ["/", "/app/rides", "/app/rides/new", "/app/stats", "/app/payback", "/app/routes", "/app/stops", `/app/stops/stop?id=${longStop.id}`, "/app/export"]) {
  test(`fits the screen with text at 200 %, its menu open too, at ${path}`, async ({ page }) => {
    const errors = errorsOf(page);
    await playApi(page, played);
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Measured once the screen has its data and its letters: the title of a
    // screen shows while it still loads (CodeRabbit on #104).
    await expect(page.locator("main .loading-state")).toHaveCount(0);
    if (path.startsWith("/app/stops/stop")) await expect(page.getByRole("heading", { level: 1 })).toHaveText(longStop.name);
    if (path === "/app/rides") await expect(page.getByRole("navigation", { name: "Bladeren door de ritten" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    const width = page.viewportSize()?.width ?? 0;

    const sticking = () =>
      page.evaluate((edge) => {
        const out = [...document.querySelectorAll("body *")].filter((element) => {
          const box = element.getBoundingClientRect();
          return box.width > 0 && (box.right > edge + 0.5 || box.left < -0.5);
        });
        return out.map((element) => `${element.tagName}.${element.className} ${(element.textContent ?? "").slice(0, 30)}`).slice(0, 3);
      }, width);
    expect(await sticking()).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await page.getByRole("button", { name: "Menu" }).click();
    await expect(page.getByRole("radio", { name: "Licht" })).toBeAttached();
    expect(await sticking()).toEqual([]);
    // Never past the bottom of the screen: it scrolls in itself, so its last
    // theme is reached there (A2 of the menu review of 3.9a).
    await expect(page.locator(".menu__panel")).toBeInViewport({ ratio: 1 });
    await page.locator(".menu__panel label", { hasText: "OLED" }).scrollIntoViewIfNeeded();
    await expect(page.locator(".menu__panel label", { hasText: "OLED" })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    expect(errors).toEqual([]);
  });
}

// The open menu of someone who is signed in, with sign-out and the four
// themes, stays on the screen: on an iPhone SE turned sideways Dark (OLED)
// fell 18 px below it (A2 of the menu review of 3.9a).
test("keeps the open menu of a signed-in Turfer on the screen", async ({ page }) => {
  const errors = errorsOf(page);
  await playApi(page, played);
  await page.goto("/app/rides");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("banner").getByRole("button", { name: "Menu" }).click();

  await expect(page.getByRole("banner").getByRole("button", { name: "Afmelden" })).toBeVisible();
  await expect(page.locator(".menu__panel")).toBeInViewport({ ratio: 1 });
  await page.locator(".menu__panel label", { hasText: "OLED" }).scrollIntoViewIfNeeded();
  await expect(page.locator(".menu__panel label", { hasText: "OLED" })).toBeInViewport({ ratio: 1 });
  expect(errors).toEqual([]);
});

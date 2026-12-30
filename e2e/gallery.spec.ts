// The overview of the shared blocks in a real browser, on every device of
// playwright.config.ts: every block in the light and the dark theme, with
// nothing sticking out of the screen, and what opens (the month grid, the
// lists, a dialog, a toast) staying inside it. Served with the headers of the
// real server, so a block that breaks the Content Security Policy fails here.
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test.ts";
import { galleryUrl } from "./gallery-address.ts";

const errorsOf = (page: Page) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
};

// What sticks out of the screen to the left or the right, by its class.
const stickingOut = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((element) => !element.closest(".visually-hidden, [hidden], .toast"))
      .filter((element) => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && (box.left < -0.5 || box.right > window.innerWidth + 0.5);
      })
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`),
  );

async function expectInside(page: Page, part: Locator) {
  await expect(part).toBeVisible();
  const box = await part.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
}

const cards = ["Tekst", "Knoppen", "Menu van de kop", "Velden", "Tegels", "Lijst", "Maandrooster", "Meldingen", "Uitklapblok", "Kleuren"];

// Light and dark follow the system; Dark (OLED) is only ever a choice, kept
// in the browser.
async function inTheme(page: Page, theme: "light" | "dark" | "oled") {
  if (theme === "oled") await page.addInitScript(() => localStorage.setItem("turfer.theme", "oled"));
  else await page.emulateMedia({ colorScheme: theme });
}

for (const [theme, background] of [
  ["light", "rgb(246, 243, 234)"],
  ["dark", "rgb(30, 34, 36)"],
  ["oled", "rgb(0, 0, 0)"],
] as const) {
  test(`shows every block in the ${theme} theme, with nothing sticking out`, async ({ page }, testInfo) => {
    const errors = errorsOf(page);
    await inTheme(page, theme);
    await page.goto(galleryUrl);

    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Bouwstenen");
    for (const card of cards) {
      await expect(page.getByRole("region", { name: card, exact: true })).toBeVisible();
    }
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(background);
    await page.evaluate(() => document.fonts.ready);

    // Nothing sticks out to the side, so nobody scrolls sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
    expect(await stickingOut(page)).toEqual([]);
    // No block of a line clips its name, also the longest the API allows
    // (L3 of the UI review of 3.9a).
    const clipped = await page.locator(".line-badge").evaluateAll((badges) =>
      badges.filter((badge) => (badge.firstElementChild?.getBoundingClientRect().width ?? 0) > badge.getBoundingClientRect().width).map((badge) => badge.textContent),
    );
    expect(clipped).toEqual([]);
    await expect(page.locator(".line-badge", { hasText: "ABCDEFGHIJKL" })).toBeVisible();

    expect(errors).toEqual([]);

    // For the eye: the page in this theme, kept with the test results. The
    // caret stays as it is: to hide it, Playwright adds a style to the page,
    // which the Content Security Policy rightly refuses. One pixel per CSS
    // pixel: at the three device pixels of an iPhone the whole gallery is
    // taller than the 32,767 pixels a picture may have.
    const picture = testInfo.outputPath(`blocks-${theme}.png`);
    await page.screenshot({ path: picture, fullPage: true, caret: "initial", scale: "css" });
    await testInfo.attach(`blocks-${theme}`, { path: picture, contentType: "image/png" });
  });
}

// The palette of the blocks: every colour with its value in each theme, read
// from the stylesheet. Each block of colour is really the colour its code
// names, and the colours of the current theme are what the page really uses.
test("shows the palette of the blocks, true to the stylesheet", async ({ page }) => {
  const errors = errorsOf(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(galleryUrl);
  const list = page.getByRole("list", { name: "Kleuren" });
  await expect(list).toBeVisible();

  const shown = await list.evaluate((element) => {
    const rgb = (hex: string) => `rgb(${[1, 3, 5].map((start) => String(parseInt(hex.slice(start, start + 2), 16))).join(", ")})`;
    const used = getComputedStyle(document.documentElement);
    return [...element.querySelectorAll("li")].map((row) => {
      const name = row.querySelector(".palette__name")?.textContent ?? "";
      const values = [...row.querySelectorAll(".palette__value")].map((value) => {
        const code = value.querySelector(".palette__code")?.textContent ?? "";
        const chip = value.querySelector(".palette__chip");
        return { theme: value.querySelector(".palette__theme")?.textContent, code, drawn: chip ? getComputedStyle(chip).backgroundColor : "", asRgb: rgb(code) };
      });
      // The build writes a colour in small letters and as short as it can
      // (#fff); the stylesheet has six capitals.
      const built = used.getPropertyValue(name).trim().toUpperCase();
      const whole = built.length === 4 ? `#${[...built.slice(1)].map((digit) => digit + digit).join("")}` : built;
      return { name, values, used: whole };
    });
  });

  expect(shown.length).toBeGreaterThan(20);
  for (const colour of shown) {
    expect(colour.values.length, colour.name).toBeGreaterThanOrEqual(2);
    for (const value of colour.values) {
      expect(value.code, colour.name).toMatch(/^#[0-9A-F]{6}$/);
      expect(value.drawn, `${colour.name} in ${value.theme ?? ""}`).toBe(value.asRgb);
    }
    // In the dark theme the page uses the value the palette shows for dark.
    expect(colour.values.find((value) => value.theme === "Donker")?.code, colour.name).toBe(colour.used);
  }
  expect(shown.find((colour) => colour.name === "--accent")?.values.map((value) => value.code)).toContain("#FFD800");
  expect(await stickingOut(page)).toEqual([]);
  expect(errors).toEqual([]);
});

// A wide screen is used: blocks stand side by side as soon as two of them
// fit. A phone keeps one column, and a line of text never gets wider than
// reads well.
test("uses the width of a wide screen, and keeps one column on a phone", async ({ page }) => {
  await page.goto(galleryUrl);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const layout = await page.evaluate(() => {
    const box = (element: Element) => {
      const { left, right, top, bottom, width } = element.getBoundingClientRect();
      return { left, right, top, bottom, width };
    };
    const main = document.querySelector("main");
    const columns = document.querySelector(".columns");
    if (!main || !columns) throw new Error("No columns on the page");
    return {
      screen: document.documentElement.clientWidth,
      main: box(main),
      sides: [...columns.children].map(box),
      widestText: Math.max(...[...document.querySelectorAll(".text, .hint, .form")].map((element) => box(element).width)),
    };
  });
  const [first, second] = layout.sides;
  if (!first || !second) throw new Error("The overview has two columns");

  expect(layout.sides).toHaveLength(2);
  if (layout.screen >= 1024) {
    // Side by side, and the page takes the screen up to its widest: 1600 px
    // since wish (d) of the UI review of 3.9a.
    expect(second.top).toBe(first.top);
    expect(second.left).toBeGreaterThan(first.right);
    expect(layout.main.width).toBeGreaterThanOrEqual(Math.min(layout.screen - 32, 1600) - 1);
  }
  if (layout.screen <= 860) {
    expect(second.top).toBeGreaterThan(first.bottom);
    expect(second.left).toBe(first.left);
  }
  expect(layout.main.width).toBeLessThanOrEqual(1600);
  expect(layout.widestText).toBeLessThanOrEqual(720);
});

test("opens the month grid and the lists inside the screen, and takes what is picked", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto(`${galleryUrl}?screen=form`);

  // The date: Turfer's own grid, not the calendar of the browser.
  const date = page.getByRole("textbox", { name: "Datum" });
  await expect(date).toHaveValue("21/12/2026");
  await page.getByRole("button", { name: "Kalender openen" }).click();
  const grid = page.getByRole("dialog", { name: "Kalender openen" });
  await expectInside(page, grid);
  await expect(grid.getByRole("button", { name: "maandag 21 december 2026" })).toBeFocused();
  await expect(grid.getByRole("button", { name: "dinsdag 22 december 2026" })).toBeDisabled();
  await page.keyboard.press("ArrowUp");
  await expect(grid.getByRole("button", { name: "maandag 14 december 2026" })).toBeFocused();
  await grid.getByRole("button", { name: "donderdag 3 december 2026" }).click();
  await expect(grid).toBeHidden();
  await expect(date).toHaveValue("03/12/2026");
  expect(await stickingOut(page)).toEqual([]);

  // A stop: type a few letters, walk the list, take one.
  const from = page.getByRole("combobox", { name: "Van (halte)" });
  await from.fill("gent");
  const list = page.getByRole("listbox", { name: "Van (halte)" });
  await expectInside(page, list);
  await expect(list.getByRole("option")).toHaveText(["Gent Zuid", "Gent Korenmarkt", "Gent Sint-Pietersstation"]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(from).toHaveValue("Gent Korenmarkt");
  await expect(list).toBeHidden();

  // A shorter list first, as the ride form offers the stops after the
  // boarding stop: each direction a group of the list, under its heading.
  const to = page.getByRole("combobox", { name: "Naar (halte)" });
  const directions = page.getByRole("listbox", { name: "Naar (halte)" });
  await to.focus();
  await page.keyboard.press("ArrowDown");
  await expectInside(page, directions);
  await expect(directions.getByRole("group", { name: "Richting Zwijnaarde Dorp" }).getByRole("option")).toHaveText(["Gent Sint-Pietersstation", "Zwijnaarde Dorp"]);
  await expect(directions.getByRole("group", { name: "Richting Gent Korenmarkt" }).getByRole("option")).toHaveText(["Gent Zuid", "Gent Korenmarkt"]);
  expect(await stickingOut(page)).toEqual([]);
  await page.keyboard.press("Escape");

  // A tap on an option takes it too.
  await to.fill("zw");
  await page.getByRole("listbox", { name: "Naar (halte)" }).getByRole("option", { name: "Zwijnaarde Dorp" }).click();
  await expect(to).toHaveValue("Zwijnaarde Dorp");

  // Two stops of one name: the municipality under each, inside the screen.
  await to.fill("markt");
  const toList = page.getByRole("listbox", { name: "Naar (halte)" });
  await expectInside(page, toList);
  await expect(toList.getByRole("option")).toHaveText(["Gent Korenmarkt", "Markt, Melle", "Markt, Merelbeke"]);
  // Found by typing, among the stops that are not in the shorter list.
  await expect(toList.getByRole("group", { name: "Andere haltes" }).getByRole("option")).toHaveText(["Markt, Melle", "Markt, Merelbeke"]);
  await toList.getByRole("option").filter({ hasText: "Merelbeke" }).click();
  await expect(to).toHaveValue("Markt");
  expect(await stickingOut(page)).toEqual([]);

  // The time tidies itself.
  const departure = page.getByRole("textbox", { name: "Gepland vertrek" });
  await departure.fill("742");
  await departure.blur();
  await expect(departure).toHaveValue("07:42");

  // A colour picked for the chosen line shows on its badge at once.
  const badge34 = page.getByRole("group", { name: "Lijn snel kiezen" }).locator(".line-badge", { hasText: /^34Lijn 34$/ });
  await expect(badge34).toHaveCSS("background-color", "rgb(25, 160, 112)");
  await page.getByRole("group", { name: "Kleur van de lijn" }).locator("label").filter({ hasText: "Rood" }).click();
  await expect(badge34).toHaveCSS("background-color", "rgb(228, 5, 33)");

  // A line from its badge, and the switch.
  await page.getByRole("group", { name: "Lijn snel kiezen" }).locator("label", { hasText: /^70aLijn 70a$/ }).click();
  await expect(page.getByRole("radio", { name: "Lijn 70a" })).toBeChecked();
  const detour = page.getByRole("switch", { name: "Omleiding of extra route" });
  await detour.click();
  await expect(detour).toBeChecked();

  // The form says what is wrong above its buttons, puts the keyboard on the
  // first wrong field, and is not sent anywhere.
  await page.getByRole("button", { name: "Rit bewaren" }).click();
  await expect(page.getByRole("alert")).toHaveText("Kijk de velden na.");
  await expect(page.getByRole("combobox", { name: "Lijn" })).toBeFocused();
  await expect(page.getByRole("combobox", { name: "Lijn" })).toHaveAttribute("aria-invalid", "true");
  expect(new URL(page.url()).search).toBe("?screen=form");
  expect(errors).toEqual([]);
});

test("opens the list to pick from, a toast and the dialogs inside the screen", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto(galleryUrl);

  // A list to pick from: real radio buttons under a button.
  const place = page.getByRole("button", { name: "Op deze plek" });
  await expect(place).toHaveText("Aan het einde");
  await place.click();
  const options = page.getByRole("group", { name: "Op deze plek" });
  await expectInside(page, options);
  await expect(options.getByRole("radio", { name: "Aan het einde" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(place).toHaveText("Na Gent Zuid");
  await expect(options).toBeVisible();
  await options.getByText("Aan het begin").click();
  await expect(options).toBeHidden();
  await expect(place).toHaveText("Aan het begin");
  await expect(place).toBeFocused();

  // A message with an action, at the bottom and inside the screen. It has
  // the cross that every message has.
  await page.getByRole("button", { name: "Toon een melding met actie" }).click();
  const toast = page.locator(".toast");
  await expectInside(page, toast);
  await expect(toast).toHaveText("Rit gewistOngedaan maken");
  await expect(toast.getByRole("button", { name: "Sluiten" })).toBeVisible();
  await toast.getByRole("button", { name: "Ongedaan maken" }).click();
  await expect(toast).toBeHidden();

  // A question: the answer first, the way out after it and in focus.
  await page.getByRole("button", { name: "Vraag om bevestiging" }).click();
  const question = page.getByRole("dialog", { name: "Rit wissen?" });
  await expectInside(page, question);
  await expect(question.getByRole("button")).toHaveText(["Wissen", "Annuleren"]);
  await expect(question.getByRole("button", { name: "Annuleren" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(question).toBeHidden();

  // A message with one button.
  await page.getByRole("button", { name: "Toon een bericht" }).click();
  const message = page.getByRole("dialog", { name: "Te vroeg" });
  await expectInside(page, message);
  await message.getByRole("button", { name: "Begrepen" }).click();
  await expect(message).toBeHidden();
  expect(errors).toEqual([]);
});

// One system for messages. Good news goes away by itself; an error stays
// until it is closed, in the same place, and covers nothing: it takes room
// at the end of the page instead of lying over it.
test("lets good news go by itself, and keeps an error until it is closed, without covering the page", async ({ page }) => {
  const errors = errorsOf(page);
  await page.emulateMedia({ colorScheme: "light" });
  await page.clock.install();
  await page.goto(galleryUrl);
  const toast = page.locator(".toast");
  // The line all round, the mark, and whether the mark shows.
  const accent = () =>
    toast.evaluate((element) => {
      const mark = element.querySelector(".toast__mark");
      return [getComputedStyle(element).borderTopColor, mark ? getComputedStyle(mark).backgroundColor : null];
    });
  // In the light theme a message is a white card, with the signals of the
  // light theme.

  await page.getByRole("button", { name: "Toon een bevestiging" }).click();
  await expect(toast).toHaveText("Rit bewaard");
  await expect(page.getByRole("status").filter({ hasText: "Rit bewaard" })).toBeVisible();
  // Good news in green, with a check.
  expect(await toast.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(255, 255, 255)");
  expect(await accent()).toEqual(["rgb(11, 122, 82)", "rgb(11, 122, 82)"]);
  await expect(toast.locator(".toast__mark--check")).toBeVisible();
  const good = await toast.boundingBox();
  await page.clock.fastForward(5_000);
  await expect(toast).toBeHidden();

  await page.getByRole("button", { name: "Toon een fout" }).click();
  await expect(toast).toHaveText("Aanmelden is niet gelukt. Probeer het opnieuw.Opnieuw");
  // Announced at once, unlike good news.
  await expect(toast).toHaveAttribute("role", "alert");
  await expectInside(page, toast);
  await page.clock.fastForward(600_000);
  await expect(toast).toBeVisible();
  // An error in red, with an exclamation mark: never colour alone.
  expect(await accent()).toEqual(["rgb(179, 38, 30)", "rgb(179, 38, 30)"]);
  await expect(toast.locator(".toast__mark--alert")).toBeVisible();

  // Room to read: the action stands beside the text only when the text
  // fits on one line; else it goes under it, and the text keeps the width.
  const parts = await toast.evaluate((element) => {
    const text = element.querySelector(".toast__text");
    const action = element.querySelector(".toast__body .button");
    const cross = element.querySelector(".button--close");
    if (!text?.firstChild || !action || !cross) throw new Error("The message has a text, an action and a cross");
    const words = document.createRange();
    words.selectNodeContents(text.firstChild);
    // One box per line of the text.
    const lines = [...words.getClientRects()];
    const box = (part: Element) => {
      const { top, bottom, left, right } = part.getBoundingClientRect();
      return { top, bottom, left, right };
    };
    return {
      lines: lines.length,
      text: { top: lines[0]?.top ?? 0, bottom: lines.at(-1)?.bottom ?? 0, right: Math.max(...lines.map((line) => line.right)) },
      action: box(action),
      cross: box(cross),
    };
  });
  const beside = parts.action.top < parts.text.bottom - 1 && parts.action.left >= parts.text.right - 1;
  if (beside) expect(parts.lines).toBe(1);
  else expect(parts.action.top).toBeGreaterThanOrEqual(parts.text.bottom - 1);
  // The cross stands apart from the text and the action.
  expect(parts.cross.left).toBeGreaterThanOrEqual(Math.max(parts.text.right, parts.action.right) - 1);

  // The same place and the same look as the one that went away: the bottom
  // of the screen, in the middle, a white card with the text of the page.
  const bad = await toast.boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  expect(Math.round((bad?.y ?? 0) + (bad?.height ?? 0))).toBe(Math.round((good?.y ?? 0) + (good?.height ?? 0)));
  expect((bad?.y ?? 0) + (bad?.height ?? 0)).toBeLessThanOrEqual(height);
  expect(
    await toast.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.backgroundColor, style.color, style.boxShadow];
    }),
  ).toEqual(["rgb(255, 255, 255)", await page.evaluate(() => getComputedStyle(document.body).color), "none"]);

  // At the end of the page it lies over nothing: the footnote stands above it.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const footer = await page.getByRole("contentinfo").boundingBox();
  const atEnd = await toast.boundingBox();
  expect((footer?.y ?? 0) + (footer?.height ?? 0)).toBeLessThanOrEqual((atEnd?.y ?? 0) + 0.5);

  // The cross, drawn by Turfer and large enough for a finger, closes it.
  const cross = toast.getByRole("button", { name: "Sluiten" });
  const size = await cross.boundingBox();
  expect([Math.round(size?.width ?? 0), Math.round(size?.height ?? 0)]).toEqual([44, 44]);
  await cross.click();
  await expect(toast).toHaveCount(0);
  expect(errors).toEqual([]);
});

// In the open date field a press on a month button keeps the focus on the
// day, so the panel stays open. The days are then drawn anew: the focus has
// to land on a day again, or the arrow keys would do nothing.
test("keeps the arrow keys working after the month is turned with the pointer", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto(galleryUrl);
  const field = page.locator(".field", { has: page.getByRole("textbox", { name: "Eerste dag" }) });
  await field.getByRole("button", { name: "Kalender openen" }).click();
  const grid = field.getByRole("dialog", { name: "Kalender openen" });
  await expect(grid.getByRole("button", { name: "maandag 21 december 2026" })).toBeFocused();

  await grid.getByRole("button", { name: "Volgende maand" }).click();
  await expect(grid.locator(".month-grid__title")).toHaveText("januari 2027");
  await expect(grid).toBeVisible();
  await expect(grid.getByRole("button", { name: "vrijdag 1 januari 2027" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(grid.getByRole("button", { name: "zaterdag 2 januari 2027" })).toBeFocused();

  await grid.getByRole("button", { name: "Vorige maand" }).click();
  await grid.getByRole("button", { name: "Vorige maand" }).click();
  await expect(grid.locator(".month-grid__title")).toHaveText("november 2026");
  await page.keyboard.press("Enter");
  await expect(grid).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Eerste dag" })).toHaveValue("01/11/2026");
  expect(errors).toEqual([]);
});

// For the eye: each kind of message, kept with the test results. The page is
// checked first; the picture is the last thing, as with the overview, since
// taking it makes Playwright add a style that the Content Security Policy
// rightly refuses.
for (const [name, opener] of [
  ["message-plain", "Toon een gewone melding"],
  ["message-success", "Toon een bevestiging"],
  ["message-action", "Toon een melding met actie"],
  ["message-warning", "Toon een waarschuwing"],
  ["message-error", "Toon een fout"],
  // What became of a write (write-message.ts): a warning that offers the
  // same write again, and an error that offers sign-in.
  ["message-unsure", "Uitkomst: niet zeker"],
  ["message-signed-out", "Uitkomst: afgemeld"],
] as const) {
  test(`shows a message: ${name}`, async ({ page }, testInfo) => {
    const errors = errorsOf(page);
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(galleryUrl);
    await page.getByRole("button", { name: opener, exact: true }).click();
    const toast = page.locator(".toast");
    await expectInside(page, toast);
    await expect(toast.getByRole("button", { name: "Sluiten" })).toBeVisible();

    // One whole: the mark, the first line of the text, an action beside it
    // and the cross stand on one line, and every message has a line all
    // round that shows on its block.
    const parts = await toast.evaluate((element) => {
      const middle = (box: DOMRect) => (box.top + box.bottom) / 2;
      const text = element.querySelector(".toast__text");
      const cross = element.querySelector(".button--close");
      const mark = element.querySelector(".toast__mark");
      const action = element.querySelector(".toast__body .button");
      if (!text?.firstChild || !cross) throw new Error("A message has a text and a cross");
      const words = document.createRange();
      words.selectNodeContents(text.firstChild);
      const lines = [...words.getClientRects()];
      const [firstLine, lastLine] = [lines[0], lines.at(-1)];
      if (!firstLine || !lastLine) throw new Error("The text has no line");
      const actionBox = action?.getBoundingClientRect();
      const block = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        line: middle(firstLine),
        cross: middle(cross.getBoundingClientRect()),
        mark: mark ? middle(mark.getBoundingClientRect()) : null,
        // Only when the action stands beside the text, not under it.
        action: actionBox && actionBox.top < firstLine.bottom ? middle(actionBox) : null,
        above: firstLine.top - block.top,
        // Under the last line of the text, unless the action stands there.
        below: actionBox && actionBox.top >= lastLine.bottom ? null : block.bottom - lastLine.bottom,
        border: [style.borderTopColor, style.backgroundColor, style.borderTopWidth],
      };
    });
    expect(Math.abs(parts.cross - parts.line)).toBeLessThanOrEqual(1.5);
    if (parts.mark !== null) expect(Math.abs(parts.mark - parts.line)).toBeLessThanOrEqual(1.5);
    if (parts.action !== null) expect(Math.abs(parts.action - parts.line)).toBeLessThanOrEqual(2.5);
    // As much room under the last line as above the first.
    if (parts.below !== null) expect(Math.abs(parts.above - parts.below)).toBeLessThanOrEqual(1.5);
    expect(parts.border[0]).not.toBe(parts.border[1]);
    expect(parts.border[2]).toBe("2px");

    const box = await toast.boundingBox();
    if (!box) throw new Error("No message to take a picture of");
    expect(errors).toEqual([]);

    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path, caret: "initial", clip: box });
    await testInfo.attach(name, { path, contentType: "image/png" });
  });
}

// The offer of the same write is the only way back to what it was about: a
// newer message takes its place on show, and it comes back once that one is
// gone (3.9b).
test("brings the offer of the same write back once a newer message is gone", async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto(galleryUrl);
  await page.getByRole("button", { name: "Toon een melding die terugkomt", exact: true }).click();
  const toast = page.locator(".toast");
  await expect(toast).toContainText("Het is niet zeker of de rit teruggezet is");
  await expect(toast).toHaveText("Rit bewaard");
  await expect(toast).toContainText("Het is niet zeker of de rit teruggezet is", { timeout: 10_000 });
  await expect(toast.getByRole("button", { name: "Opnieuw proberen" })).toBeVisible();
  await expectInside(page, toast);
  await toast.getByRole("button", { name: "Sluiten" }).click();
  await expect(toast).toBeHidden();
  expect(errors).toEqual([]);
});

// Flat, and the same in both themes: what is chosen is a block of Turfer's
// yellow with dark letters, in the theme choice as in any list.
test("draws what is chosen the same way in every control and theme", async ({ page }) => {
  for (const theme of ["light", "dark", "oled"] as const) {
    await inTheme(page, theme);
    await page.goto(galleryUrl);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.getByRole("button", { name: "Op deze plek" }).click();

    const chosen = await page.evaluate(() =>
      [".page-header input:checked + label", ".select__option input:checked + label", ".month-grid__day--chosen"].map((selector) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`No ${selector}`);
        const style = getComputedStyle(element);
        return [style.backgroundColor, style.color, style.boxShadow, style.backgroundImage];
      }),
    );

    expect(chosen, theme).toEqual(Array.from({ length: 3 }, () => ["rgb(255, 216, 0)", "rgb(26, 29, 31)", "none", "none"]));

    // A day with rides is no day that was picked: a flat block of its own,
    // the deep colour of the theme, never the accent.
    const marked = await page.evaluate(() => {
      const day = document.querySelector(".month-grid__day--marked:not(.month-grid__day--chosen)");
      if (!day) throw new Error("No day with rides");
      const probe = document.createElement("i");
      probe.style.color = "var(--deep)";
      document.body.append(probe);
      const deep = getComputedStyle(probe).color;
      probe.remove();
      const style = getComputedStyle(day);
      return { background: style.backgroundColor, deep, shadow: style.boxShadow };
    });
    expect(marked.background, theme).toBe(marked.deep);
    expect(marked.background, theme).not.toBe("rgb(255, 216, 0)");
    expect(marked.shadow, theme).toBe("none");
  }
});

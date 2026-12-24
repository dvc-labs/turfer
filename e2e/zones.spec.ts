// What comes back on every screen sits in the same place and has the same
// size on every screen, on every device: the theme choice, sign out, back,
// the title and the main action. The screens of Turfer itself are measured
// next to the sample screens of the overview, which fill every zone.
import type { Page } from "@playwright/test";
import { expect, test } from "./test.ts";
import { goldenAccount, goldenToday } from "../tests/web/golden-account.ts";
import { network, rideOf } from "../tests/web/invented.ts";
import { galleryUrl } from "./gallery-address.ts";
import { playApi } from "./played.ts";

// A file of another account, with a ride the account does not have.
const otherFile = () => ({
  format: "turfer",
  version: 1,
  lines: [{ id: rideOf(1).line_id, public_number: "3", mode: "bus", color: null }],
  stops: network.stops.map(({ id, name, municipality }) => ({ id, name, municipality })),
  routes: [],
  segments: [],
  wallet: [],
  rides: [{ ...rideOf(9, { planned_departure: "18:00" }), version: undefined, deleted: undefined }].map((ride) => {
    const row: Record<string, unknown> = { ...ride };
    delete row["version"];
    delete row["deleted"];
    return row;
  }),
});

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
type Measured = Partial<Record<"theme" | "signOut" | "back" | "title" | "main" | "wait" | "footer", Box>> & { primaryButtons: number };

// Measured at the top of the page, with the letters loaded. A page that
// waits has no title yet; its ring shows after a moment.
async function measure(page: Page, waits = false): Promise<Measured> {
  await expect(waits ? page.locator("main .loading-state__spinner") : page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => {
    const box = (element: Element | null | undefined) => {
      if (!element) return undefined;
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
    };
    const named = (name: string, scope: string) =>
      [...document.querySelectorAll(`${scope} button, ${scope} a`)].find((control) => control.textContent === name);
    const measured = {
      theme: box(document.querySelector("header fieldset")),
      signOut: box(named("Afmelden", "header")),
      back: box(named("Terug", "main")),
      title: box(document.querySelector("h1")),
      main: box(document.querySelector("main .button--primary")),
      // The ring of a page that waits, not one inside a block.
      wait: box(document.querySelector("main > .page-content > .loading-state .loading-state__spinner")),
      footer: box(document.querySelector("footer")),
      primaryButtons: document.querySelectorAll(".button--primary").length,
    };
    return Object.fromEntries(Object.entries(measured).filter(([, value]) => value !== undefined)) as Measured;
  });
}

test("keeps the theme, sign out, back, the title and the main action in their place on every screen", async ({ page }) => {
  const screens: Record<string, Measured> = {};
  for (const [name, address] of [
    ["coming soon", "/"],
    ["sign in", "/app"],
    ["not found", "/app/does-not-exist"],
    ["sample: short", `${galleryUrl}?screen=short`],
    ["sample: waiting", `${galleryUrl}?screen=waiting`],
    ["sample: not found", `${galleryUrl}?screen=not-found`],
    ["sample: list", `${galleryUrl}?screen=list`],
    ["sample: form", `${galleryUrl}?screen=form`],
    ["sample: stats", `${galleryUrl}?screen=stats`],
    ["sample: blocks", galleryUrl],
  ] as const) {
    await page.goto(address);
    screens[name] = await measure(page, name === "sample: waiting");
  }
  // The screens of someone who is signed in: the rides and the form of a ride.
  await playApi(page, { ...network, rides: [rideOf(1)] });
  await page.goto("/app/rides");
  await expect(page.getByRole("link", { name: "Nieuwe rit" })).toBeVisible();
  screens["rides"] = await measure(page);
  await page.goto("/app/rides/new");
  await expect(page.getByRole("button", { name: "Rit opslaan" })).toBeVisible();
  screens["ride form"] = await measure(page);
  // The same form at the address of a ride that is changed (step 3.5a).
  await page.goto(`/app/rides/edit?id=${rideOf(1).id}`);
  await expect(page.getByRole("button", { name: "Wijziging opslaan" })).toBeVisible();
  screens["ride edit form"] = await measure(page);
  // The routes and the route maker (step 3.7), whose main action is the
  // one of the page, after both cards.
  await page.goto("/app/routes");
  await expect(page.getByRole("link", { name: "Nieuwe route" })).toBeVisible();
  screens["routes"] = await measure(page);
  await page.goto("/app/routes/new");
  await expect(page.getByRole("button", { name: "Route opslaan" })).toBeVisible();
  screens["route form"] = await measure(page);
  // Export and import (step 3.8): no main action until a preview says the
  // import writes something.
  await page.goto("/app/export");
  await expect(page.getByRole("button", { name: "Bestand bewaren" })).toBeVisible();
  screens["export"] = await measure(page);
  // With a preview that writes, the import is the main action of the page.
  await page.locator("input[type=file]").setInputFiles({
    name: "turfer-export.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(otherFile())),
  });
  await expect(page.getByRole("button", { name: "Importeren" })).toBeVisible();
  screens["export with preview"] = await measure(page);
  // The statistics and the payback of a pass (step 3.6), on the made-up
  // rides of the golden test.
  await page.unrouteAll();
  await playApi(page, { ...goldenAccount, today: goldenToday });
  await page.goto("/app/stats");
  await expect(page.getByText("Beloningen", { exact: true }).first()).toBeVisible();
  screens["stats"] = await measure(page);
  await page.goto("/app/payback");
  await expect(page.getByText("Dagen te gaan", { exact: true })).toBeVisible();
  screens["payback"] = await measure(page);

  const all = Object.entries(screens);
  const having = (zone: keyof Omit<Measured, "primaryButtons">) =>
    all.flatMap(([name, measured]) => (measured[zone] ? [[name, measured[zone]] as const] : []));

  // The theme choice: on every screen, always in the same place.
  expect(having("theme").map(([name]) => name)).toEqual(all.map(([name]) => name));
  for (const [name, box] of having("theme")) expect(box, name).toEqual(screens["coming soon"]?.theme);

  // Sign out: only when signed in, always in the same place of the header.
  expect(having("signOut").map(([name]) => name)).toEqual([
    "sample: list",
    "sample: form",
    "sample: stats",
    "sample: blocks",
    "rides",
    "ride form",
    "ride edit form",
    "routes",
    "route form",
    "export",
    "export with preview",
    "stats",
    "payback",
  ]);
  for (const [name, box] of having("signOut")) expect(box, name).toEqual(screens["rides"]?.signOut);

  // Back: always left, directly under the header.
  expect(having("back").map(([name]) => name)).toEqual([
    "sample: list",
    "sample: form",
    "sample: stats",
    "sample: blocks",
    "ride form",
    "ride edit form",
    "routes",
    "route form",
    "export",
    "export with preview",
    "stats",
    "payback",
  ]);
  for (const [name, box] of having("back")) expect(box, name).toEqual(screens["sample: list"]?.back);

  // The title starts at the same edge on every screen of its kind: a short
  // screen sits in the middle, as wide as a line of text; a screen of the
  // app uses the width of the screen. Under back it has the same height.
  const short = ["coming soon", "sign in", "not found", "sample: short", "sample: not found"];
  const full = ["sample: list", "sample: form", "sample: stats", "sample: blocks", "ride form", "ride edit form", "routes", "route form", "export", "export with preview", "stats", "payback"];
  for (const kind of [short, full]) {
    expect(new Set(kind.map((name) => screens[name]?.title?.x)).size, kind.join()).toBe(1);
  }
  // A page that waits shows nothing else: its ring stands in the middle of
  // the page, as its footnote does, whatever the device. Not the middle of
  // the window: where the system draws a scroll bar, as Chromium on Linux,
  // the page keeps room for it (scrollbar-gutter in base.css).
  expect(having("wait").map(([name]) => name)).toEqual(["sample: waiting"]);
  const { wait, footer } = screens["sample: waiting"] ?? {};
  const middle = (box: Box | undefined) => (box?.x ?? 0) + (box?.width ?? 0) / 2;
  expect(footer).toBeDefined();
  expect(Math.abs(middle(wait) - middle(footer))).toBeLessThanOrEqual(1);
  expect(new Set(full.map((name) => screens[name]?.title?.y)).size).toBe(1);
  // The rides have no screen before them, so no back: their title starts at
  // the same edge, higher up.
  expect(screens["rides"]?.title?.x).toBe(screens["ride form"]?.title?.x);

  // The main action: at most one primary button per screen, at the edge of
  // the content, as tall everywhere. Alone on its row on a phone it is as
  // wide as the content; on a wider screen as wide as its words.
  for (const [name, measured] of all) {
    if (name !== "sample: blocks") expect(measured.primaryButtons, name).toBeLessThanOrEqual(1);
  }
  const mains = having("main").filter(([name]) => name !== "sample: blocks");
  expect(mains.map(([name]) => name)).toEqual([
    "sign in",
    "not found",
    "sample: short",
    "sample: not found",
    "sample: list",
    "sample: form",
    "rides",
    "ride form",
    "ride edit form",
    "routes",
    "route form",
    "export with preview",
  ]);
  for (const [name, box] of mains) {
    expect(box.x, name).toBe(screens[name]?.title?.x);
    expect(box.height, name).toBe(48);
  }
  const narrow = (page.viewportSize()?.width ?? 0) < 560;
  const alone = mains.filter(([name]) => !name.endsWith("form")).map(([, box]) => box.width);
  if (narrow) expect(new Set(alone).size).toBe(1);

  // The header is as wide on a short screen as on a full one, and on a wide
  // screen a screen of the app starts further left than a short one.
  const width = page.viewportSize()?.width ?? 0;
  if (width >= 1024) expect(screens["sample: list"]?.title?.x).toBeLessThan(screens["coming soon"]?.title?.x ?? 0);

  // A finger finds every one of them: sign out, back and the theme are
  // compact to the eye, 36 pixels, with an edge for the finger around them.
  expect(screens["rides"]?.signOut?.height).toBe(36);
  expect(screens["sample: list"]?.back?.height).toBe(36);
  expect(screens["coming soon"]?.theme?.height).toBe(36);
});

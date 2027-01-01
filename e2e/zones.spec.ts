// What comes back on every screen sits in the same place and has the same
// size on every screen, on every device: the way into the app and the menu
// of the header (with sign-out and the theme, wish (b) of 2026-12-30, and
// one step less to sign in, Beslissingen 2026-12-31), back, the title and
// the main action. The screens of Turfer itself are measured
// next to the sample screens of the overview, which fill every zone.
import type { Page } from "@playwright/test";
import { expect, test } from "./test.ts";
import { goldenAccount, goldenToday } from "../tests/web/golden-account.ts";
import { network, rideOf, stops } from "../tests/web/invented.ts";
import { galleryUrl } from "./gallery-address.ts";
import { playApi } from "./played.ts";

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
type Measured = Partial<Record<"menu" | "way" | "back" | "title" | "main" | "action" | "zone" | "cancel" | "wait" | "footer", Box>> & {
  primaryButtons: number;
  // Whether the main action has its row to itself: no other button of its
  // row stands at its height, however wide either is.
  alone?: boolean;
  // What the menu of the header offers first: sign out, or nothing.
  account?: string;
  // The way into the app beside the menu: Aanmelden or Mijn ritten.
  wayIn?: string;
};

// Measured at the top of the page, with the letters loaded. A page that
// waits has no title yet; its ring shows after a moment. A page that shows
// the way into the app is measured once it knows who is there: before, it
// keeps only the place of the link (CodeRabbit on #108).
async function measure(page: Page, waits = false, wayIn = true): Promise<Measured> {
  await expect(waits ? page.locator("main .loading-state__spinner") : page.getByRole("heading", { level: 1 })).toBeVisible();
  if (wayIn) await expect(page.locator("header .account-link:not(.account-link--kept)")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => {
    const box = (element: Element | null | undefined) => {
      if (!element) return undefined;
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
    };
    const named = (name: string, scope: string) =>
      [...document.querySelectorAll(`${scope} button, ${scope} a`)].find((control) => control.textContent === name);
    const first = document.querySelector("header .menu__panel > .menu__item:first-child > :is(button, a)");
    // Not the place a page keeps while it asks who is there.
    const way = document.querySelector("header .account-link:not(.account-link--kept)");
    const measured = {
      menu: box(document.querySelector("header .menu__opener")),
      way: box(way),
      account: first?.textContent ?? undefined,
      wayIn: way?.textContent ?? undefined,
      back: box(named("Terug", "main")),
      title: box(document.querySelector("h1")),
      main: box(document.querySelector("main .button--primary")),
      // The row of the main action, from its first button to its last: with
      // a button beside the main action, such as "Nog geen account?" on
      // sign-in, the row stands in the middle of a short screen.
      action: (() => {
        const parts = [...document.querySelectorAll("main .page-action .button-row > *")].map((part) => part.getBoundingClientRect());
        if (parts.length === 0) return undefined;
        const left = Math.min(...parts.map((part) => part.left));
        const right = Math.max(...parts.map((part) => part.right));
        const top = Math.min(...parts.map((part) => part.top));
        const bottom = Math.max(...parts.map((part) => part.bottom));
        return { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
      })(),
      // The zone of the main action, as wide as the content.
      zone: box(document.querySelector("main .page-action")),
      alone: (() => {
        const row = [...document.querySelectorAll("main .page-action .button-row > *")];
        const main = row.find((part) => part.classList.contains("button--primary"));
        if (!main) return undefined;
        const { top, bottom } = main.getBoundingClientRect();
        return row.filter((part) => part !== main).every((part) => {
          const other = part.getBoundingClientRect();
          return other.bottom <= top || other.top >= bottom;
        });
      })(),
      // The way out of a form, beside its main action in the zone of the page.
      cancel: box(named("Annuleren", "main .page-action")),
      // The ring of a page that waits, not one inside a block.
      wait: box(document.querySelector("main > .page-content > .loading-state .loading-state__spinner")),
      footer: box(document.querySelector("footer")),
      primaryButtons: document.querySelectorAll(".button--primary").length,
    };
    return Object.fromEntries(Object.entries(measured).filter(([, value]) => value !== undefined)) as Measured;
  });
}

test("keeps the menu, back, the title and the main action in their place on every screen", async ({ page }) => {
  const screens: Record<string, Measured> = {};
  for (const [name, address] of [
    ["coming soon", "/"],
    ["sign in", "/app"],
    ["not found", "/app/does-not-exist"],
    ["register", "/app/register"],
    ["sample: short", `${galleryUrl}?screen=short`],
    ["sample: waiting", `${galleryUrl}?screen=waiting`],
    ["sample: not found", `${galleryUrl}?screen=not-found`],
    ["sample: register", `${galleryUrl}?screen=register`],
    ["sample: list", `${galleryUrl}?screen=list`],
    ["sample: form", `${galleryUrl}?screen=form`],
    ["sample: stats", `${galleryUrl}?screen=stats`],
    ["sample: blocks", galleryUrl],
  ] as const) {
    await page.goto(address);
    screens[name] = await measure(page, name === "sample: waiting", !["sign in", "sample: waiting"].includes(name));
  }
  // The screens of someone who is signed in: the rides and the form of a ride.
  await playApi(page, { ...network, rides: [rideOf(1)] });
  await page.goto("/app/rides");
  await expect(page.getByRole("link", { name: "Nieuwe rit" })).toBeVisible();
  screens["rides"] = await measure(page);
  await page.goto("/app/rides/new");
  await expect(page.getByRole("button", { name: "Rit bewaren" })).toBeVisible();
  screens["ride form"] = await measure(page);
  // The same form at the address of a ride that is changed (step 3.5a).
  await page.goto(`/app/rides/edit?id=${rideOf(1).id}`);
  await expect(page.getByRole("button", { name: "Wijziging bewaren" })).toBeVisible();
  screens["ride edit form"] = await measure(page);
  // The routes and the route maker (step 3.7), whose main action is the
  // one of the page, after both cards.
  await page.goto("/app/routes");
  await expect(page.getByRole("link", { name: "Nieuwe route" })).toBeVisible();
  screens["routes"] = await measure(page);
  await page.goto("/app/routes/new");
  await expect(page.getByRole("button", { name: "Route bewaren" })).toBeVisible();
  screens["route form"] = await measure(page);
  // Export and import (step 3.8): two cards, each with its own action, and
  // no main action of the page (Beslissingen, 2026-12-25).
  await page.goto("/app/export");
  await expect(page.getByRole("button", { name: "Bestand bewaren" })).toBeVisible();
  screens["export"] = await measure(page);
  // The stops (step 3.9d): only to read, so no main action.
  await page.goto("/app/stops");
  await expect(page.getByRole("textbox", { name: "Halte zoeken" })).toBeVisible();
  screens["stops"] = await measure(page);
  await page.goto(`/app/stops/stop?id=${stops.station.id}`);
  await expect(page.getByRole("link", { name: "Nieuwe rit vanaf hier" })).toBeVisible();
  screens["stop"] = await measure(page);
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
  const having = (zone: keyof Omit<Measured, "primaryButtons" | "account" | "wayIn" | "alone">) =>
    all.flatMap(([name, measured]) => (measured[zone] ? [[name, measured[zone]] as const] : []));

  // The menu: on every screen, always in the same place, at the far end of
  // the header.
  expect(having("menu").map(([name]) => name)).toEqual(all.map(([name]) => name));
  for (const [name, box] of having("menu")) expect(box, name).toEqual(screens["coming soon"]?.menu);

  // The way into the app, beside the menu: for a visitor the link to sign
  // in, for a signed-in Turfer the way to the rides; on sign-in itself and
  // on a page that waits only its place, which keeps the menu where it is on
  // every other screen, also where the header wraps on the narrowest phone.
  // It ends where the menu begins, on every screen.
  expect(all.filter(([, measured]) => measured.wayIn === "Aanmelden").map(([name]) => name)).toEqual([
    "coming soon",
    "not found",
    "register",
    "sample: short",
    "sample: not found",
    "sample: register",
  ]);
  expect(all.filter(([, measured]) => measured.wayIn === undefined).map(([name]) => name)).toEqual(["sign in", "sample: waiting"]);
  expect(all.filter(([, measured]) => measured.wayIn === "Mijn ritten").map(([name]) => name)).toEqual([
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
    "stops",
    "stop",
    "stats",
    "payback",
  ]);
  for (const [name, box] of having("way")) {
    expect(box.y, name).toBe(screens["coming soon"]?.menu?.y);
    expect(box.height, name).toBe(screens["coming soon"]?.menu?.height);
    // As wide in every state: Aanmelden keeps the room of Mijn ritten.
    expect(box.width, name).toBe(screens["coming soon"]?.way?.width);
    expect(box.x + box.width, name).toBeLessThan(screens["coming soon"]?.menu?.x ?? 0);
    expect(box.x + box.width, name).toBe((screens["coming soon"]?.way?.x ?? 0) + (screens["coming soon"]?.way?.width ?? 0));
  }

  // Sign out first in the menu, only when signed in; never sign-in, which
  // has its link in the header.
  expect(all.filter(([, measured]) => measured.account === "Aanmelden")).toEqual([]);
  expect(all.filter(([, measured]) => measured.account === "Afmelden").map(([name]) => name)).toEqual([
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
    "stops",
    "stop",
    "stats",
    "payback",
  ]);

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
    "stops",
    "stop",
    "stats",
    "payback",
  ]);
  for (const [name, box] of having("back")) expect(box, name).toEqual(screens["sample: list"]?.back);

  // The title stands at the same place on every screen of its kind: a short
  // screen sits in the middle, as wide as a line of text, with its title in
  // the middle (Beslissingen 2026-12-30); a screen of the app uses the width
  // of the screen, its title at the left edge. Under back it has the same
  // height.
  const short = ["coming soon", "sign in", "not found", "sample: short", "sample: not found"];
  const full = ["sample: list", "sample: form", "sample: stats", "sample: blocks", "ride form", "ride edit form", "routes", "route form", "export", "stops", "stop", "stats", "payback"];
  // The middle of a box measured in whole pixels may round to either side:
  // one pixel apart is the same middle.
  const centre = (box: Box | undefined) => (box?.x ?? 0) + (box?.width ?? 0) / 2;
  const centres = short.map((name) => centre(screens[name]?.title));
  expect(Math.max(...centres) - Math.min(...centres), short.join()).toBeLessThanOrEqual(1);
  expect(Math.abs(centre(screens["sign in"]?.title) - (page.viewportSize()?.width ?? 0) / 2)).toBeLessThanOrEqual(8);
  expect(new Set(full.map((name) => screens[name]?.title?.x)).size, full.join()).toBe(1);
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
  // the same edge, higher up. So does the form to register, a screen of
  // its own for a visitor, whose way back is the way to sign in in the
  // header (Beslissingen 2027-01-01).
  expect(screens["rides"]?.title?.x).toBe(screens["ride form"]?.title?.x);
  for (const name of ["register", "sample: register"]) {
    expect(screens[name]?.title?.x, name).toBe(screens["rides"]?.title?.x);
    expect(screens[name]?.title?.y, name).toBe(screens["rides"]?.title?.y);
  }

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
    "register",
    "sample: short",
    "sample: not found",
    "sample: register",
    "sample: list",
    "sample: form",
    "rides",
    "ride form",
    "ride edit form",
    "routes",
    "route form",
    "stop",
  ]);
  // Under the title: on a short screen in the middle, as the title
  // (Beslissingen 2026-12-30), the main action with what stands beside it
  // (on sign-in "Nog geen account?", Beslissingen 2026-12-31); on a screen
  // of the app at its left edge.
  for (const [name, box] of mains) {
    if (short.includes(name)) expect(Math.abs(centre(screens[name]?.action) - centre(screens[name]?.title)), name).toBeLessThanOrEqual(1);
    else expect(box.x, name).toBe(screens[name]?.title?.x);
    expect(box.height, name).toBe(48);
  }
  // A form keeps with the main action of the page, with Annuleren after
  // it: the ride form and the route maker alike (Beslissingen 2026-12-30,
  // choice 1). On the same row where both fit; on the narrowest phone a
  // long main action, as "Wijziging bewaren", leaves Annuleren the row
  // under it, at the same edge, as every row of buttons does.
  expect(having("cancel").map(([name]) => name)).toEqual(["sample: form", "ride form", "ride edit form", "route form"]);
  const phone = (page.viewportSize()?.width ?? 0) < 560;
  for (const [name, box] of having("cancel")) {
    const main = screens[name]?.main;
    if (!phone || box.y === main?.y) {
      expect(box.y, name).toBe(main?.y);
      expect(box.x, name).toBeGreaterThan(main?.x ?? 0);
    } else {
      expect(box.y, name).toBeGreaterThan(main?.y ?? 0);
      expect(box.x, name).toBe(main?.x);
    }
  }
  const narrow = (page.viewportSize()?.width ?? 0) < 560;
  // Alone on its row, with no other button at its height, the main action
  // is as wide as the content on a phone, whatever stands under it
  // (CodeRabbit on #117: judged by the width of the whole row, a main
  // action narrower than Registreren met Google under it fell out of the
  // check). Where a button beside it fits on the same row, as Registreren
  // met Google beside Registreren on a wider phone, it is as wide as its
  // words.
  const alone = mains.filter(([name]) => !name.endsWith("form") && screens[name]?.alone === true);
  if (narrow) {
    expect(alone.length).toBeGreaterThan(0);
    for (const [name, box] of alone) expect(box.width, name).toBe(screens[name]?.zone?.width);
  }

  // The header is as wide on a short screen as on a full one, and on a wide
  // screen a screen of the app starts further left than a short one.
  const width = page.viewportSize()?.width ?? 0;
  if (width >= 1024) expect(screens["sample: list"]?.title?.x).toBeLessThan(screens["coming soon"]?.title?.x ?? 0);

  // A finger finds every one of them: the menu and back are compact to the
  // eye, 36 pixels, with an edge for the finger around them.
  expect(screens["sample: list"]?.back?.height).toBe(36);
  expect(screens["coming soon"]?.menu?.height).toBe(36);
  expect(screens["coming soon"]?.way?.height).toBe(36);
});

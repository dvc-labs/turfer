// packages/core in every browser and on every phone, in the browser's own
// engine, Temporal included: the golden test of tests/core/golden.test.ts,
// and the travel time on the nights the clocks change. Where the browser has
// no Temporal of its own, as Safari on the Mac, the polyfill comes first, as
// on the page of the app: the figures must be the same with it. Vite bundles the code
// in memory; nothing is written to disk and no page of the server is needed.
import type { Page } from "@playwright/test";
import { expect, test } from "./test.ts";
import { build, type Rolldown } from "vite";
import type { goldenFigures } from "../tests/core/golden.ts";
import type { travelMinutes } from "../packages/core/src/index.ts";
import { recordedFigures } from "../tests/core/recorded.ts";

async function bundle(entry: string, name: string) {
  const output = (await build({
    configFile: false,
    logLevel: "silent",
    build: { write: false, minify: false, lib: { entry, formats: ["iife"], name } },
  })) as Rolldown.RolldownOutput[];
  const code = output[0]?.output[0]?.code;
  if (!code) throw new Error(`Vite made no bundle of ${entry}`);
  return code;
}

let golden = "";
let core = "";
let polyfill = "";

test.beforeAll(async () => {
  golden = await bundle("tests/core/golden.ts", "TurferGolden");
  core = await bundle("packages/core/src/index.ts", "TurferCore");
  polyfill = await bundle("apps/web/src/temporal-polyfill.ts", "TurferTemporal");
});

async function load(page: Page, code: string) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("about:blank");
  if (!(await page.evaluate(() => "Temporal" in globalThis))) await page.addScriptTag({ content: polyfill });
  await page.addScriptTag({ content: code });
  return errors;
}

test("gives the same figures as the artefact", async ({ page }) => {
  const errors = await load(page, golden);

  const actual = await page.evaluate(() => {
    const figures = (window as unknown as { TurferGolden: { goldenFigures: typeof goldenFigures } }).TurferGolden;
    return figures.goldenFigures();
  });

  expect(actual).toEqual(recordedFigures());
  expect(errors).toEqual([]);
});

test("counts real minutes on the nights the clocks change", async ({ page }) => {
  const errors = await load(page, core);

  const minutes = await page.evaluate(() => {
    const { travelMinutes: minutesOf } = (window as unknown as { TurferCore: { travelMinutes: typeof travelMinutes } })
      .TurferCore;
    const night = (day: string, departure = "01:50", arrival = "03:10") =>
      minutesOf({
        service_date: day,
        planned_departure: departure,
        planned_arrival: arrival,
        departure_delay_min: null,
        arrival_delay_min: null,
      });
    return [
      night("2027-03-28"),
      night("2027-10-31"),
      night("2027-01-15"),
      // An arrival in the hour that comes twice, earlier on the clock than
      // the departure: its second time, on that night only.
      night("2027-10-31", "02:50", "02:10"),
      night("2027-10-30", "02:50", "02:10"),
    ];
  });

  expect(minutes).toEqual([20, 140, 80, 20, 23 * 60 + 20]);
  expect(errors).toEqual([]);
});

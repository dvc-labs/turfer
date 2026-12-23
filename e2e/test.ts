// The test and expect of every spec. Safari on the Mac does not know Temporal
// yet, while the WebKit of Playwright does. So a project says whether its
// pages keep the Temporal of the browser (playwright.config.ts): desktop
// Safari and the smallest iPhone open every page without it, as that Safari
// does, and each of their tests also proves that the page loads the polyfill
// when it needs one. The other iPhone keeps the Temporal of WebKit, so that
// way stays tested there too. Chromium and Firefox keep their own.
import { test as base, expect } from "@playwright/test";

export interface TemporalOptions {
  // False: every page of the project opens without Temporal.
  ownTemporal: boolean;
}

export const test = base.extend<TemporalOptions>({
  ownTemporal: [true, { option: true }],
  context: async ({ context, ownTemporal }, use) => {
    if (!ownTemporal) {
      await context.addInitScript(() => {
        delete (globalThis as { Temporal?: unknown }).Temporal;
      });
    }
    await use(context);
  },
});

export { expect };

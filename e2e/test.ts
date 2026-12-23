// The test and expect of every spec. Safari on the Mac does not know Temporal
// yet, while the WebKit of Playwright does: there every page opens without it,
// as in that Safari, so that each test in WebKit also proves that the page
// loads the polyfill when it needs one. Chromium and Firefox keep their own.
import { test as base, expect } from "@playwright/test";

export const test = base.extend({
  context: async ({ context, browserName }, use) => {
    if (browserName === "webkit") {
      await context.addInitScript(() => {
        delete (globalThis as { Temporal?: unknown }).Temporal;
      });
    }
    await use(context);
  },
});

export { expect };

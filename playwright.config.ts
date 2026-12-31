// End-to-end tests in a real browser, against the real server and the built
// web app. The server gets a fresh database with its migrations on the test
// Postgres (TEST_DATABASE_URL, see e2e/server.ts). The other settings are made
// up: no mail leaves, and no request reaches Google (e2e/app.spec.ts stops
// the browser before it does).
import { defineConfig, devices } from "@playwright/test";
import { galleryUrl } from "./e2e/gallery-address.ts";
import type { TemporalOptions } from "./e2e/test.ts";

const address = "http://127.0.0.1:8080";

export default defineConfig<TemporalOptions>({
  testDir: "e2e",
  forbidOnly: true,
  retries: 0,
  reporter: "list",
  use: { baseURL: address, trace: "retain-on-failure" },
  // The engines of today's browsers: Chrome and Edge, Firefox, and Safari.
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    // Safari on the Mac does not know Temporal yet: its pages open without
    // it, and so do those of the smallest iPhone, so that the polyfill is
    // proven on a desktop and on a phone. The other iPhone keeps the Temporal
    // of WebKit (e2e/test.ts).
    { name: "webkit", use: { ...devices["Desktop Safari"], ownTemporal: false } },
    // Phones, upright and sideways, in the engine each one really uses.
    { name: "iphone", use: { ...devices["iPhone 15"] } },
    { name: "iphone-landscape", use: { ...devices["iPhone 15 landscape"] } },
    { name: "iphone-se", use: { ...devices["iPhone SE"], ownTemporal: false } },
    { name: "iphone-se-landscape", use: { ...devices["iPhone SE landscape"], ownTemporal: false } },
    { name: "android", use: { ...devices["Pixel 7"] } },
    { name: "android-landscape", use: { ...devices["Pixel 7 landscape"] } },
  ],
  webServer: [
    {
      command: "npm run build && node e2e/server.ts",
      url: `${address}/healthz`,
      reuseExistingServer: false,
      timeout: 120_000,
      // e2e/server.ts drops its database when it stops.
      gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
      env: {
        NODE_ENV: "development",
        APP_URL: address,
        ADMIN_URL: "http://127.0.0.1:8081",
        SMTP_HOST: "127.0.0.1",
        SMTP_PORT: "1025",
        MAIL_FROM: "noreply@example.com",
        GOOGLE_CLIENT_ID: "invented-client-id",
        GOOGLE_CLIENT_SECRET: "invented-client-secret",
        GOOGLE_ALLOWED_SUB: "100000000000000000001",
        AUTH_SERVER_SECRET: "invented-server-secret-0123456789abcdefghijklmnop",
        AUTH_HMAC_KEY: "invented-hmac-key-0123456789abcdefghijklmnopqrstu",
        NOTE_KEYS: "1:invented-note-key-0123456789abcdefghijklmnopq",
        PASSWORD_PEPPERS: "1:invented-pepper-0123456789abcdefghijklmnopqrstu",
      },
    },
    // The overview of the shared blocks, which the server of Turfer never
    // shows: built apart and served with the same headers.
    {
      command: "node e2e/gallery-server.ts",
      url: galleryUrl,
      reuseExistingServer: false,
      timeout: 120_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
    },
  ],
});

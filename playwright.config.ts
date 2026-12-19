// End-to-end tests in a real browser, against the real server and the built
// web app. The settings are made up: the coming-soon page needs no database,
// no mail and no sign-in.
import { defineConfig, devices } from "@playwright/test";

const address = "http://127.0.0.1:8080";

export default defineConfig({
  testDir: "e2e",
  forbidOnly: true,
  retries: 0,
  reporter: "list",
  use: { baseURL: address, trace: "retain-on-failure" },
  // The engines of today's browsers: Chrome and Edge, Firefox, and Safari.
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    // Phones, upright and sideways, in the engine each one really uses.
    { name: "iphone", use: { ...devices["iPhone 15"] } },
    { name: "iphone-landscape", use: { ...devices["iPhone 15 landscape"] } },
    { name: "iphone-se", use: { ...devices["iPhone SE"] } },
    { name: "iphone-se-landscape", use: { ...devices["iPhone SE landscape"] } },
    { name: "android", use: { ...devices["Pixel 7"] } },
    { name: "android-landscape", use: { ...devices["Pixel 7 landscape"] } },
  ],
  webServer: {
    command: "npm run build && node apps/server/src/index.ts",
    url: `${address}/healthz`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NODE_ENV: "development",
      DATABASE_URL: "postgres://turfer:invented@127.0.0.1:5432/turfer",
      AUTH_DATABASE_URL: "postgres://turfer:invented@127.0.0.1:5432/turfer",
      APP_URL: address,
      ADMIN_URL: "http://127.0.0.1:8081",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: "1025",
      MAIL_FROM: "noreply@example.com",
      GOOGLE_CLIENT_ID: "invented-client-id",
      GOOGLE_CLIENT_SECRET: "invented-client-secret",
    },
  },
});

// Made-up settings for tests that build the app. Nothing here reaches a real
// service: the database address is never used unless a test passes its own.
import { type Config, loadConfig } from "../apps/server/src/config.ts";

export const inventedEnv = {
  DATABASE_URL: "postgres://turfer:invented@127.0.0.1:5432/turfer",
  AUTH_DATABASE_URL: "postgres://turfer:invented-auth@127.0.0.1:5432/turfer",
  APP_URL: "http://127.0.0.1:8080",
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
} as const;

// GOOGLE_ALLOWED_SUB_TWO is optional, so it is not in inventedEnv: a test that
// wants a second account names it.
type Setting = keyof typeof inventedEnv | "GOOGLE_ALLOWED_SUB_TWO";

export function testConfig(overrides: Partial<Record<Setting, string>> = {}): Config {
  return loadConfig({ ...inventedEnv, ...overrides });
}

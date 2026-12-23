// What every screen of the app gets from main.ts: the language, the session,
// the client of the API, the way to another screen, and the clock. A test
// hands in its own.
import type { Locale } from "@turfer/core";
import type { Translator } from "@turfer/i18n";
import type { Client } from "./api.ts";
import type { Session } from "./sign-in.ts";

// Whether a screen is still the one on show; the router hands each visit its
// own.
export type { Still } from "./components/router.ts";

export interface App {
  t: Translator["t"];
  locale: Locale;
  session: Session;
  client: Client;
  // Goes to another screen, at its address under /app.
  go: (address: string, options?: { replace?: boolean }) => void;
  // The query of the address on show, such as ?id=….
  search: () => string;
  // Today and the time of now, as on the clock in Brussels: 2026-12-21, 07:42.
  today: () => string;
  now: () => string;
  // A new id for a row this device makes.
  newId: () => string;
}

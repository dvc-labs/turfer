// What every screen of the app gets from main.ts: the language, the session,
// the client of the API, the way to another screen, and the clock. A test
// hands in its own.
import type { Locale } from "@turfer/core";
import type { Translator } from "@turfer/i18n";
import type { Client } from "./api.ts";
import type { Session } from "./sign-in.ts";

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

// Whether a screen is still the one on show. What a screen fetched may arrive
// after the visitor went elsewhere: it then draws nothing.
export type Still = () => boolean;

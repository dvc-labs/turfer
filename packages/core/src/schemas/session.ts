// Whether this browser is signed in. It says nothing about any account, so
// the web app can ask before it knows who is there.
import { z } from "zod";
// Sets zod to jitless before this module makes a schema (core-schemas.test.ts).
import { Locale } from "./common.ts";

export const SessionState = z.strictObject({
  signed_in: z.boolean(),
});
export type SessionState = z.infer<typeof SessionState>;

// Every screen of the app has an address: /app, then words of lower-case
// letters and digits, joined by single hyphens. One rule for the router,
// which shows a screen only at such an address, and for sign-in, which sends
// a browser back only to one.
export const appBase = "/app";
const screenAddress = /^\/app(\/[a-z0-9]+(-[a-z0-9]+)*)*$/;

// Longer than any screen will be. The address to come back to rides in a
// cookie while a browser is at Google, and a cookie has little room.
export const longestScreenAddress = 200;

export const isScreenAddress = (path: string): boolean => path.length <= longestScreenAddress && screenAddress.test(path);

// What a page sends with the start of a sign-in: the path of the screen to
// come back to, and whether the session stays signed in (the switch on the
// sign-in screen). A page that registers with Google sends the two yeses of
// a registration as well (registration.ts): a first sign-in makes an account
// only with them. And the language of the mails of that new account, as
// chosen on the screen to register (the first external review of
// turfer#117). Nothing else: no query, no other site.
export const SignInRequest = z.object({
  return_to: z.string().refine(isScreenAddress),
  stay_signed_in: z.boolean().optional(),
  accepted_terms: z.literal(true).optional(),
  at_least_13: z.literal(true).optional(),
  locale: Locale.optional(),
});
export type SignInRequest = z.infer<typeof SignInRequest>;

// Where a browser comes back after signing in: the screen the page named,
// and /app for anything else. Anyone can send anything here, so whatever is
// not the address of a screen is not refused but replaced: a link can then
// never lead someone who signs in to another site.
export function returnAddress(request: unknown): string {
  const named = z.object({ return_to: SignInRequest.shape.return_to }).safeParse(request);
  return named.success ? named.data.return_to : appBase;
}

// Whether a session stays signed in: only when the page says so in as many
// words. Anything else, a page of an older build included, gets the short
// session.
export const staysSignedIn = (request: unknown): boolean => z.object({ stay_signed_in: z.literal(true) }).safeParse(request).success;

// The language of the mails that a page sends with the start of a
// registration with Google; a language Turfer does not write is none.
export const chosenLocale = (request: unknown): Locale | undefined => z.object({ locale: Locale }).safeParse(request).data?.locale;

// The answer to the start of a sign-in: the address at Google to go to. Only
// https: the server names the address, and the page checks it.
export const SignInStart = z.object({ url: z.url({ protocol: /^https$/ }) });

// Why sign-in sent the browser back without a session, as the code in the
// error parameter of the address. account_not_allowed: the Google account
// may not get in while registration is closed. Any other code is a failure
// on the way, such as a sign-in that took too long.
export const signInRefused = "account_not_allowed";

// terms_not_accepted: a Google account that may get in, but has no account
// at Turfer yet, signed in without the two yeses of a registration. It
// registers first, on the screen that asks them (step 4.1).
export const termsNotAccepted = "terms_not_accepted";

// terms_changed: the two yeses came, but for another version of the terms
// than the server holds when the browser comes back from Google, or for
// none, as a start made before versions rode along. A rollout of new terms
// while someone is at Google; the account is not made, and the page asks
// both yeses again.
export const termsChanged = "terms_changed";

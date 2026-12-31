// Registration with e-mail and password (step 4.1): what a page sends, and
// the one answer it gets back. The server checks a registration with this
// schema before Better Auth gets anything, and builds the library's body
// itself from what passed: a page chooses no name, picture or address to go
// back to.
import { z } from "zod";
import { Locale } from "./common.ts";
import { rule } from "./errors.ts";

// The longest address a mail can be sent to.
export const longestAddress = 254;

// One spelling per address, as Better Auth keeps it: small letters. Every
// address that Turfer itself looks up, counts or keeps goes through this.
export const normalAddress = (address: string): string => address.toLowerCase();

// zod's own check of an address takes no space, line break or NUL.
export const EmailAddress = z.string().max(longestAddress).pipe(z.email());

// 8 to 128 characters, each character counted once (NIST SP 800-63B-4), in
// one spelling (NFC), as the server hashes it. No other rule: no digit or
// sign asked, never trimmed. The second step at every sign-in and the check
// of breaches carry the rest (Beslissingen, 2026-12-31).
export const passwordLength = { min: 8, max: 128 } as const;
const characters = (password: string) => [...password.normalize("NFC")].length;
export const Password = z
  .string()
  .refine((password) => characters(password) >= passwordLength.min, rule("password_too_short"))
  .refine((password) => characters(password) <= passwordLength.max, rule("password_too_long"));

// Agreeing to the terms and declaring to be 13 or older: two plain yeses,
// nothing else. The version of the terms and the time are the server's.
const agreement = { accepted_terms: z.literal(true), at_least_13: z.literal(true) };
export const agreesToTerms = (request: unknown): boolean => z.object(agreement).safeParse(request).success;

// The version of the terms a new account agrees to. A draft until the final
// terms of step 7.1, which every account is then asked again.
export const termsVersion = "concept-2026-12";

export const SignUpRequest = z.object({
  email: EmailAddress,
  password: Password,
  // The language of the account, for its mails: prefilled with the
  // language of the browser.
  locale: Locale,
  ...agreement,
});
export type SignUpRequest = z.infer<typeof SignUpRequest>;

// The same answer for every address: new, known, invited or not. It says
// only what a page shows next.
export const SignUpAnswer = z.strictObject({ next: z.literal("confirm_address") });
export type SignUpAnswer = z.infer<typeof SignUpAnswer>;

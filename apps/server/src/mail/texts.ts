// The words of the mails, one file per language of an account: NL, FR, DE
// and EN (Beslissingen 2027-01-01). They live with the server and not in
// packages/i18n, whose files are the screens' (only Dutch until step 6.1,
// and a second language there would change the page of every visitor whose
// browser speaks it), and which the image of the server does not carry.
// Subject and sender come only from here and from MAIL_FROM, never from a
// request (accounts.md in turfer-ops, "Links en inhoud van mails").
import type { Locale } from "@turfer/core";
import de from "./texts/de.json" with { type: "json" };
import en from "./texts/en.json" with { type: "json" };
import fr from "./texts/fr.json" with { type: "json" };
import nl from "./texts/nl.json" with { type: "json" };

export type MailTexts = typeof nl;

// Every language has the keys of Dutch: the typecheck refuses a file that
// lacks one, and tests/mail/templates.test.ts one that has more.
export const mailTexts: Record<Locale, MailTexts> = { nl, fr, de, en };

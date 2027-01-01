// The mails of Turfer, written out in the language of the account, as HTML
// and as text (Beslissingen 2027-01-01). The HTML has the look of the app:
// its colours, corners and sizes (look.ts), light and dark where the mail
// program knows both, and the name Turfer as a picture inside the mail, so
// that nothing is loaded from a server: no web font, no picture, no script.
// Every value in the HTML is escaped (html in blocks.ts), subject and sender come
// only from the texts, and a link may only start with APP_URL
// (linksStartWith); the mail of a code has none, since the code is typed in
// the tab that registered (accounts.md in turfer-ops, "Links en inhoud van
// mails").
import type { Locale } from "@turfer/core";
import { card, code, page, paragraph, wordmark } from "./blocks.ts";
import type { InlineImage } from "./postbox.ts";
import { mailTexts } from "./texts.ts";

// Every mail is a page of the shared blocks (blocks.ts).
export { html } from "./blocks.ts";

// What a mail says, by its kind. The code of a registration arrives with
// step 4.2, which also sets how long a code is valid.
export interface RegistrationCode {
  kind: "registration_code";
  code: string;
  minutes: number;
}
export type MailContent = RegistrationCode;

export interface WrittenMail {
  subject: string;
  // The name of the sender; its address is MAIL_FROM.
  fromName: string;
  text: string;
  html: string;
  attachments: InlineImage[];
}

// Every link in a mail starts with APP_URL and its slash, never with
// anything from a request: the mail module refuses one that does not. That
// is every address with http: or https:, whatever slashes follow it
// (https:\\host, https:/host: a browser puts them right; the second
// external re-review of turfer#117) and wherever it starts, also glued to a
// word, every href and src of the HTML whatever
// it holds (a path, //, javascript:, mailto:), the picture inside the mail
// aside, and every // or \\ that no http: or https: stands right before, as
// //host in the text or in a style: a webmail makes https://host of it (the
// external reviews of turfer#117).
export function linksStartWith(written: string, appUrl: string): void {
  const own = `${appUrl.replace(/\/+$/, "")}/`;
  const ours = (link: string) => `${link}/`.startsWith(own);
  const links = [
    ...[...written.matchAll(/https?:[^\s"'<>]*/gi)].map(([link]) => link),
    ...[...written.matchAll(/\b(?:href|src)\s*=\s*("[^"]*"|'[^']*'|[^\s>]*)/gi)]
      .map(([, value = ""]) => value.replace(/^(["'])(.*)\1$/s, "$2"))
      .filter((value) => value !== `cid:${wordmark.cid}`),
  ];
  if (!links.every(ours) || /(?<!https?:)[\\/]{2}/i.test(written)) throw new Error("A mail may only link to Turfer itself");
}

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name] ?? ""));

function registrationCode(locale: Locale, { code: value, minutes }: RegistrationCode): Omit<WrittenMail, "attachments"> {
  const texts = mailTexts[locale];
  const words = texts.registrationCode;
  const where = fill(words.where, { minutes });

  const plain = [words.intro, "", value, "", where, "", words.ignore, "", texts.footer, ""].join("\n");
  const written = page(
    { locale, subject: words.subject, footer: texts.footer },
    card(paragraph(words.intro), code(value), paragraph(where), paragraph(words.ignore, { tone: "soft", last: true })),
  );

  return { subject: words.subject, fromName: texts.from, text: plain, html: written };
}

export function renderMail(content: MailContent, locale: Locale, appUrl: string): WrittenMail {
  const mail = registrationCode(locale, content);
  linksStartWith(mail.text, appUrl);
  linksStartWith(mail.html, appUrl);
  return { ...mail, attachments: [wordmark] };
}

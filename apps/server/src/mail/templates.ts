// The mails of Turfer, written out in the language of the account, as HTML
// and as text (Beslissingen 2027-01-01). The HTML has the look of the app:
// its colours, corners and sizes (look.ts), light and dark where the mail
// program knows both, and the name Turfer as a picture inside the mail, so
// that nothing is loaded from a server: no web font, no picture, no script.
// Every value in the HTML is escaped (html below), subject and sender come
// only from the texts, and a link may only start with APP_URL
// (linksStartWith); the mail of a code has none, since the code is typed in
// the tab that registered (accounts.md in turfer-ops, "Links en inhoud van
// mails").
import { readFileSync } from "node:fs";
import type { Locale } from "@turfer/core";
import { look } from "./look.ts";
import type { InlineImage } from "./postbox.ts";
import { mailTexts } from "./texts.ts";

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

// Markup that is already safe, such as the style sheet of the mail: html
// puts it in as it is, and escapes everything else.
class Markup {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}
const safe = (text: string) => new Markup(text);

const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value: string) => value.replace(/[&<>"']/g, (sign) => escapes[sign] ?? sign);

// HTML with every value escaped: text, attributes and numbers alike.
export function html(parts: TemplateStringsArray, ...values: (string | number | Markup)[]): string {
  return parts.reduce((written, part, at) => {
    const value = values[at - 1];
    return written + (value instanceof Markup ? value.text : escape(String(value))) + part;
  });
}


// The name Turfer as the app draws its display title, twice as large as it
// is shown, so that it is sharp on every screen (styles.md in turfer-ops,
// "Het woordmerk in een mail", says how it is made).
const wordmark: InlineImage = {
  filename: "turfer.png",
  content: readFileSync(new URL("wordmark.png", import.meta.url)),
  contentType: "image/png",
  cid: "turfer-wordmark",
};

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

const wordmarkSize = { width: 128, height: 44 };

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name] ?? ""));

const { light, dark, scale } = look;

// The dark theme for a mail program that asks for it: Apple Mail and most
// others with prefers-color-scheme, Outlook on the web by its own marks.
// Where neither works, the mail stays light.
const darkRules = [
  ["mail-page", `background-color: ${dark.background} !important;`],
  ["mail-card", `background-color: ${dark.surface} !important;`],
  ["mail-text", `color: ${dark.text} !important;`],
  ["mail-soft", `color: ${dark["text-soft"]} !important;`],
  ["mail-muted", `color: ${dark.muted} !important;`],
  ["mail-code", `background-color: ${dark.background} !important; color: ${dark.text} !important;`],
] as const;
const styleSheet = safe(
  [
    "body { margin: 0; padding: 0; width: 100% !important; }",
    `@media (max-width: 480px) { .mail-card { padding: ${scale["space-4"]} !important; } }`,
    `@media (prefers-color-scheme: dark) { ${darkRules.map(([name, rule]) => `.${name} { ${rule} }`).join(" ")} }`,
    darkRules.map(([name, rule]) => `[data-ogsc] .${name}, [data-ogsb] .${name} { ${rule} }`).join(" "),
  ].join("\n"),
);

// Inside a style attribute: html escapes the quotes of the font's name.
const text = `font-family: ${scale["font-text"]}; font-size: ${scale["text-m"]}; line-height: ${scale["leading-text"]};`;

function registrationCode(locale: Locale, { code, minutes }: RegistrationCode): Omit<WrittenMail, "attachments"> {
  const texts = mailTexts[locale];
  const words = texts.registrationCode;
  const where = fill(words.where, { minutes });

  const plain = [words.intro, "", code, "", where, "", words.ignore, "", texts.footer, ""].join("\n");

  const written = html`<!doctype html>
<html lang="${locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<title>${words.subject}</title>
<style>
${styleSheet}
</style>
</head>
<body class="mail-page" style="margin: 0; padding: 0; background-color: ${light.background};">
<div role="article" aria-roledescription="email" aria-label="${words.subject}" lang="${locale}" class="mail-page" style="background-color: ${light.background}; padding: ${scale["space-6"]} ${scale["space-4"]};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: ${scale["dialog-width"]}; margin: 0 auto; border-collapse: separate;">
<tr><td style="padding: 0 0 ${scale["space-5"]} 0;"><img src="cid:${wordmark.cid}" width="${wordmarkSize.width}" height="${wordmarkSize.height}" alt="Turfer" style="display: block; border: 0; outline: none;"></td></tr>
<tr><td class="mail-card" style="background-color: ${light.surface}; border-radius: ${scale["radius-large"]}; padding: ${scale["space-5"]};">
<p class="mail-text" style="margin: 0 0 ${scale["space-4"]} 0; color: ${light.text}; ${text}">${words.intro}</p>
<p class="mail-code" style="margin: 0 0 ${scale["space-4"]} 0; padding: ${scale["space-4"]} ${scale["space-5"]}; background-color: ${light.background}; border-radius: ${scale["radius-medium"]}; color: ${light.text}; font-family: ${scale["font-text"]}; font-size: ${scale["text-2xl"]}; font-weight: ${scale["weight-title"]}; letter-spacing: ${scale["tracking-label"]}; line-height: 1; font-variant-numeric: tabular-nums;">${code}</p>
<p class="mail-text" style="margin: 0 0 ${scale["space-4"]} 0; color: ${light.text}; ${text}">${where}</p>
<p class="mail-soft" style="margin: 0; color: ${light["text-soft"]}; font-family: ${scale["font-text"]}; font-size: ${scale["text-s"]}; line-height: ${scale["leading-text"]};">${words.ignore}</p>
</td></tr>
<tr><td class="mail-muted" style="padding: ${scale["space-4"]} 0 0 0; color: ${light.muted}; font-family: ${scale["font-text"]}; font-size: ${scale["text-s"]}; line-height: ${scale["leading-text"]};">${texts.footer}</td></tr>
</table>
</div>
</body>
</html>
`;

  return { subject: words.subject, fromName: texts.from, text: plain, html: written };
}

export function renderMail(content: MailContent, locale: Locale, appUrl: string): WrittenMail {
  const mail = registrationCode(locale, content);
  linksStartWith(mail.text, appUrl);
  linksStartWith(mail.html, appUrl);
  return { ...mail, attachments: [wordmark] };
}

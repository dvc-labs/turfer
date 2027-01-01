// The shared blocks of a mail, as the web app has its own
// (apps/web/src/components): every mail of Turfer is a page of these blocks,
// so that each has the look of the app (look.ts) and keeps its shape where
// the mail program picks the colours itself. A new mail takes these blocks
// and gets a sample in the catalogue (catalog.ts, npm run mail:catalog).
//
// Outlook in its dark mode picks the colour of a block itself, and folds the
// white of the card and the warm white of the page and the code into nearly
// one grey; the classic Outlook for Windows reads no corner, no padding of a
// paragraph and no max-width, and reads a bgcolor first. So the card and the
// code are table cells, each with its colour also as a bgcolor, and with the
// line of a card of the app round it (.card in components.css), which stays
// when the fills merge. A table that only that Outlook reads gives it the
// width of a dialog; every other program reads the max-width.
import { readFileSync } from "node:fs";
import type { Locale } from "@turfer/core";
import { look } from "./look.ts";
import type { InlineImage } from "./postbox.ts";

// Markup that is already safe, such as the style sheet of the mail or a
// block: html puts it in as it is, and escapes everything else. Only this
// module makes it, so that every value of a mail is escaped: others may name
// the type, never make one.
class Markup {
  readonly text: string;
  // Makes the type its own: a plain object with a text is no Markup, and no
  // copied prototype makes one either.
  readonly #made = true;
  constructor(text: string) {
    this.text = text;
  }
  static madeHere(value: unknown): value is Markup {
    return typeof value === "object" && value !== null && #made in value;
  }
}
const safe = (text: string) => new Markup(text);

// Blocks put together, one under the other: only what the blocks made, also
// when the type is got round, so that nothing lands in a mail unescaped.
function together(blocks: readonly Markup[]): Markup {
  if (!blocks.every((block) => Markup.madeHere(block))) throw new TypeError("Only the blocks of a mail go into a mail");
  return safe(blocks.map((block) => block.text).join("\n"));
}
export type { Markup };

const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value: string) => value.replace(/[&<>"']/g, (sign) => escapes[sign] ?? sign);

// HTML with every value escaped: text, attributes and numbers alike.
export function html(parts: TemplateStringsArray, ...values: (string | number | Markup)[]): string {
  return parts.reduce((written, part, at) => {
    const value = values[at - 1];
    return written + (Markup.madeHere(value) ? value.text : escape(String(value))) + part;
  });
}

// The name Turfer as the app draws its display title, twice as large as it
// is shown, so that it is sharp on every screen (styles.md in turfer-ops,
// "Het woordmerk in een mail", says how it is made).
export const wordmark: InlineImage = {
  filename: "turfer.png",
  content: readFileSync(new URL("wordmark.png", import.meta.url)),
  contentType: "image/png",
  cid: "turfer-wordmark",
};
const wordmarkSize = { width: 128, height: 44 };

const { light, dark, scale } = look;

// The dark theme for a mail program that asks for it: Apple Mail and most
// others with prefers-color-scheme, Outlook on the web by its own marks.
// Outlook sets those marks (data-ogsc, data-ogsb) on a block whose colours
// it changed itself, so a rule reaches what lies inside that block,
// [data-ogsb] .name: it reads no .name[data-ogsb]. Where neither works, the
// mail stays light, and the lines keep the blocks apart.
const darkRules = [
  ["mail-page", `background-color: ${dark.background} !important;`],
  ["mail-card", `background-color: ${dark.surface} !important; border-color: ${dark.line} !important;`],
  ["mail-text", `color: ${dark.text} !important;`],
  ["mail-soft", `color: ${dark["text-soft"]} !important;`],
  ["mail-muted", `color: ${dark.muted} !important;`],
  ["mail-code", `background-color: ${dark.background} !important; border-color: ${dark.line} !important; color: ${dark.text} !important;`],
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
const line = (colour: string) => `border: ${scale.border} solid ${colour};`;
const dialogWidth = Number.parseInt(scale["dialog-width"], 10);

// A paragraph of the card, in the colour of text or of softer text (such as
// what to do with a mail one did not ask for), with room under it unless it
// is the last.
export function paragraph(words: string, { tone = "text", last = false }: { tone?: "text" | "soft"; last?: boolean } = {}): Markup {
  const margin = last ? "0" : `0 0 ${scale["space-4"]} 0`;
  return tone === "soft"
    ? safe(
        html`<p class="mail-soft" style="margin: ${margin}; color: ${light["text-soft"]}; font-family: ${scale["font-text"]}; font-size: ${scale["text-s"]}; line-height: ${scale["leading-text"]};">${words}</p>`,
      )
    : safe(html`<p class="mail-text" style="margin: ${margin}; color: ${light.text}; ${text}">${words}</p>`);
}

// A code alone in its own cell, large, in the letters of the app's labels,
// each digit as wide as the next.
export function code(value: string): Markup {
  return safe(
    html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 ${scale["space-4"]} 0; border-collapse: separate;">
<tr><td class="mail-code" bgcolor="${light.background}" style="padding: ${scale["space-4"]} ${scale["space-5"]}; background-color: ${light.background}; ${line(light.line)} border-radius: ${scale["radius-medium"]}; color: ${light.text}; font-family: ${scale["font-text"]}; font-size: ${scale["text-2xl"]}; font-weight: ${scale["weight-title"]}; letter-spacing: ${scale["tracking-label"]}; line-height: 1; font-variant-numeric: tabular-nums;">${value}</td></tr>
</table>`,
  );
}

// The card of a mail, as the card of the app: its surface, its corners and
// its line, with the blocks it holds in the order they are given.
export function card(...blocks: Markup[]): Markup {
  return safe(
    html`<tr><td class="mail-card" bgcolor="${light.surface}" style="background-color: ${light.surface}; ${line(light.line)} border-radius: ${scale["radius-large"]}; padding: ${scale["space-5"]};">
${together(blocks)}
</td></tr>`,
  );
}

export interface PageOptions {
  locale: Locale;
  // The subject, as the title of the page and the name of the article.
  subject: string;
  // The small print under the card.
  footer: string;
}

// A whole mail: the page of the app's background, the name Turfer as a
// picture inside the mail, the cards it is given, and the small print.
export function page({ locale, subject, footer }: PageOptions, ...cards: Markup[]): string {
  return html`<!doctype html>
<html lang="${locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<title>${subject}</title>
<style>
${styleSheet}
</style>
</head>
<body class="mail-page" style="margin: 0; padding: 0; background-color: ${light.background};">
<div role="article" aria-roledescription="email" aria-label="${subject}" lang="${locale}" class="mail-page" style="background-color: ${light.background}; padding: ${scale["space-6"]} ${scale["space-4"]};">
<!--[if mso]><table role="presentation" width="${dialogWidth}" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding: ${scale["space-6"]} 0;"><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: ${scale["dialog-width"]}; margin: 0 auto; border-collapse: separate;">
<tr><td style="padding: 0 0 ${scale["space-5"]} 0;"><img src="cid:${wordmark.cid}" width="${wordmarkSize.width}" height="${wordmarkSize.height}" alt="Turfer" style="display: block; border: 0; outline: none;"></td></tr>
${together(cards)}
<tr><td class="mail-muted" style="padding: ${scale["space-4"]} 0 0 0; color: ${light.muted}; font-family: ${scale["font-text"]}; font-size: ${scale["text-s"]}; line-height: ${scale["leading-text"]};">${footer}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</div>
</body>
</html>
`;
}

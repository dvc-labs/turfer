// The mails of Turfer, written out in the language of the account: the same
// texts in NL, FR, DE and EN, every value escaped in the HTML, no link in the
// mail of a code, nothing loaded from elsewhere, and the colours, corners and
// sizes of the app itself (Beslissingen 2027-01-01).
import { readFileSync } from "node:fs";
import { locales } from "@turfer/core";
import { describe, expect, it } from "vitest";
import { html, linksStartWith, renderMail } from "../../apps/server/src/mail/templates.ts";
import { look } from "../../apps/server/src/mail/look.ts";
import { mailTexts } from "../../apps/server/src/mail/texts.ts";

const appUrl = "https://turfer.example";
const code = "482915";
const registrationCode = { kind: "registration_code", code, minutes: 10 } as const;

// Every key of a dictionary, sorted.
const keysOf = (texts: object, prefix = ""): string[] =>
  Object.entries(texts)
    .flatMap(([key, value]) => (typeof value === "string" ? [prefix + key] : keysOf(value as object, `${prefix}${key}.`)))
    .sort();
const valuesOf = (texts: object): string[] => Object.values(texts).flatMap((value) => (typeof value === "string" ? [value] : valuesOf(value as object)));

// The width and height a PNG says it has, from its header.
const sizeOfPng = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

describe("the texts of the mails", () => {
  it("are there in every language of an account, with the same keys, none empty", () => {
    const dutch = keysOf(mailTexts.nl);
    for (const locale of locales) {
      expect(keysOf(mailTexts[locale]), locale).toEqual(dutch);
      for (const value of valuesOf(mailTexts[locale])) expect(value.trim(), locale).not.toBe("");
    }
  });

  it("say how long a code is valid in every language, and nothing else of their own to fill in", () => {
    for (const locale of locales) {
      const placeholders = valuesOf(mailTexts[locale]).flatMap((value) => [...value.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]));
      expect(placeholders, locale).toEqual(["minutes"]);
    }
  });
});

describe("the mail with the code of a registration", () => {
  it.each(locales)("is written out in %s: subject, sender, the code, how long it is valid, and what to do if nobody asked", (locale) => {
    const texts = mailTexts[locale];
    const mail = renderMail(registrationCode, locale, appUrl);
    expect(mail.subject).toBe(texts.registrationCode.subject);
    expect(mail.fromName).toBe(texts.from);
    const where = texts.registrationCode.where.replace("{{minutes}}", "10");
    for (const part of [texts.registrationCode.intro, code, where, texts.registrationCode.ignore, texts.footer]) {
      expect(mail.text, locale).toContain(part);
    }
    // In the HTML the French spaces before : and ? stay what they are.
    for (const part of [code, html`${where}`, html`${texts.registrationCode.ignore}`, html`${texts.footer}`]) {
      expect(mail.html, locale).toContain(part);
    }
    expect(mail.html).toContain(`<html lang="${locale}"`);
    expect(mail.html).toContain(`<title>${html`${texts.registrationCode.subject}`}</title>`);
  });

  it("holds no link: the code is typed in the tab that registered", () => {
    for (const locale of locales) {
      const mail = renderMail(registrationCode, locale, appUrl);
      expect(mail.text).not.toMatch(/https?:|www\./i);
      expect(mail.html).not.toMatch(/https?:|www\.|<a[\s>]|href=/i);
    }
  });

  it("does not put the code in its subject, so that it is not on a locked screen", () => {
    for (const locale of locales) expect(renderMail(registrationCode, locale, appUrl).subject).not.toContain(code);
  });

  it("loads nothing from elsewhere: no script, link, import, web font or picture from a server", () => {
    const { html: written } = renderMail(registrationCode, "nl", appUrl);
    expect(written).not.toMatch(/<script|<link|@import|@font-face|url\(|src="(?!cid:)/i);
  });

  it("carries the name Turfer as a picture inside the mail, at twice the size it is shown", () => {
    const mail = renderMail(registrationCode, "nl", appUrl);
    expect(mail.attachments).toHaveLength(1);
    const [wordmark] = mail.attachments;
    expect(wordmark?.contentType).toBe("image/png");
    expect(wordmark?.content.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const shown = new RegExp(`<img src="cid:${wordmark?.cid ?? "none"}" width="(\\d+)" height="(\\d+)" alt="Turfer"`).exec(mail.html);
    expect(shown).not.toBeNull();
    const size = sizeOfPng(wordmark?.content ?? Buffer.alloc(24));
    expect(size).toEqual({ width: Number(shown?.[1]) * 2, height: Number(shown?.[2]) * 2 });
    // Small: a few kilobytes, not a second mail.
    expect(wordmark?.content.length).toBeLessThan(16 * 1024);
  });

  it("is light and dark as the app is, where the mail program knows both", () => {
    const { html: written } = renderMail(registrationCode, "nl", appUrl);
    expect(written).toContain('<meta name="color-scheme" content="light dark">');
    expect(written).toContain('<meta name="supported-color-schemes" content="light dark">');
    expect(written).toContain("@media (prefers-color-scheme: dark)");
    expect(written).toContain(look.light.background);
    expect(written).toContain(look.dark.background);
  });
});

describe("the HTML of a mail", () => {
  it("escapes every value it puts in", () => {
    expect(html`<p title="${`"x"`}">${"<b>Tom & 'Jerry'</b>"}</p>`).toBe('<p title="&quot;x&quot;">&lt;b&gt;Tom &amp; &#39;Jerry&#39;&lt;/b&gt;</p>');
  });

  it("refuses a link that does not start with APP_URL, wherever it stands", () => {
    expect(() => linksStartWith("Open https://turfer.example/app/register", appUrl)).not.toThrow();
    for (const elsewhere of [
      "Open https://elders.example/app",
      "Open http://turfer.example/app",
      "Open https://turfer.example.elders.example/app",
      '<a href="https://elders.example">x</a>',
      "Open HTTPS://ELDERS.EXAMPLE",
    ]) {
      expect(() => linksStartWith(elsewhere, appUrl), elsewhere).toThrow();
    }
  });

  // Not only an address with http: or https:: every href and src, whatever
  // it holds, and every // that no https: stands right before, as //host in
  // the text or in a style (the first external review of turfer#117; a
  // webmail makes https://host of //host and \\host).
  it("refuses an href or src that does not start with APP_URL, whatever it holds, and a // that no https: stands before", () => {
    for (const ours of ["Open https://turfer.example/app/register.", "(https://turfer.example/app)", '<a href="https://turfer.example/app/reset#abc">x</a>', '<a href="https://turfer.example/app?a=1&amp;b=2">x</a>', '<img src="cid:turfer-wordmark" width="128">']) {
      expect(() => linksStartWith(ours, appUrl), ours).not.toThrow();
    }
    for (const elsewhere of [
      '<a href="/app">x</a>',
      '<a href="//elders.example/x">x</a>',
      '<img src="//elders.example/p.png">',
      "<a href=//elders.example/x>x</a>",
      "<a href='/x'>x</a>",
      '<a href="">x</a>',
      '<a href="https:/elders.example/x">x</a>',
      '<a href="https:\\\\elders.example/x">x</a>',
      '<a href="\\\\elders.example/x">x</a>',
      '<a href="https&#58;//elders.example/x">x</a>',
      '<a href="javascript:alert(1)">x</a>',
      '<a href="data:text/html,x">x</a>',
      '<a href="mailto:x@elders.example">x</a>',
      '<a href="ftp://elders.example/x">x</a>',
      '<img src="cid:other">',
      "Open //elders.example/x",
      '<td style="background: url(//elders.example/p.png)">x</td>',
      // A scheme with slashes a browser puts right, in the text, a style or
      // a srcset (the second external re-review of turfer#117).
      "Open https:\\\\elders.example/x",
      "Open https:/\\elders.example/x",
      "Open https:/elders.example/x",
      '<td style="background: url(https:/elders.example/p.png)">x</td>',
      '<img src="cid:turfer-wordmark" srcset="https:\\\\elders.example/p.png 2x">',
      // Glued to a word, as by a missing space (the second external
      // re-review of turfer#117, third round).
      "Codehttps://elders.example",
      "123456https://elders.example",
      "_https://elders.example/x_",
    ]) {
      expect(() => linksStartWith(elsewhere, appUrl), elsewhere).toThrow();
    }
  });
});

describe("the look of a mail", () => {
  const styles = (file: string) => readFileSync(new URL(`../../apps/web/src/styles/${file}`, import.meta.url), "utf8");
  const block = (css: string, selector: string) =>
    new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? "";
  const token = (css: string, name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(css)?.[1]?.trim();
  // A mail program knows no rem of its own: 16 pixels, as a browser does.
  const inPixels = (value: string | undefined) => (value?.endsWith("rem") ? `${String(Number(value.slice(0, -3)) * 16)}px` : value);

  it("takes its colours from the light and the dark theme of the app", () => {
    const tokens = styles("tokens.css");
    const themes = { light: block(tokens, ':root[data-theme="light"]'), dark: block(tokens, ':root,\n:root[data-theme="dark"]') };
    for (const theme of ["light", "dark"] as const) {
      expect(themes[theme], theme).not.toBe("");
      for (const [name, value] of Object.entries(look[theme])) expect(value, `${theme} --${name}`).toBe(token(themes[theme], name));
    }
  });

  it("takes its corners, spaces, sizes and letters from the scale of the app", () => {
    const scale = styles("scale.css");
    for (const [name, value] of Object.entries(look.scale)) expect(value, `--${name}`).toBe(inPixels(token(scale, name)));
  });

  // Outlook in its dark mode picks the colours of a block itself, and folds
  // the white of the card and the warm white of the page and the code into
  // nearly one grey; the classic Outlook for Windows reads no padding of a
  // paragraph and reads a bgcolor first. What stays is the shape: each block
  // a table cell with its colour also as a bgcolor, and the line of a card
  // of the app round it (.card in components.css).
  const tagOf = (written: string, name: string) => new RegExp(`<(\\w+) class="${name}"([^>]*)>`).exec(written);

  it("keeps the card and the code block apart where Outlook picks the colours itself: table cells with a bgcolor and the line of a card of the app", () => {
    const written = renderMail(registrationCode, "nl", appUrl).html;
    for (const [name, fill] of [
      ["mail-card", look.light.surface],
      ["mail-code", look.light.background],
    ] as const) {
      const tag = tagOf(written, name);
      expect(tag?.[1], name).toBe("td");
      expect(tag?.[2], name).toContain(`bgcolor="${fill}"`);
      expect(tag?.[2], name).toContain(`background-color: ${fill};`);
      expect(tag?.[2], name).toContain(`border: ${look.scale.border} solid ${look.light.line};`);
    }
    expect(written).toMatch(/<td class="mail-code"[^>]*>482915<\/td>/);
  });

  it("keeps that line in the dark theme, by prefers-color-scheme and by Outlook's own marks, in the form Outlook reads", () => {
    const sheet = /<style>([\s\S]*?)<\/style>/.exec(renderMail(registrationCode, "nl", appUrl).html)?.[1] ?? "";
    const lines = sheet.split("\n");
    const media = lines.find((line) => line.startsWith("@media (prefers-color-scheme: dark)")) ?? "";
    const marks = lines.find((line) => line.startsWith("[data-ogsc]")) ?? "";
    for (const name of ["mail-card", "mail-code"]) {
      expect(media, name).toMatch(new RegExp(`\\.${name} \\{[^}]*border-color: ${look.dark.line} !important;`));
      expect(marks, name).toMatch(new RegExp(`\\[data-ogsc\\] \\.${name}, \\[data-ogsb\\] \\.${name} \\{[^}]*border-color: ${look.dark.line} !important;`));
    }
    // Outlook sets its marks on a block whose colours it changed, and reads
    // no .name[data-ogsb]: only what lies inside that block.
    expect(sheet).not.toMatch(/[\w-]\[data-og/);
  });

  it("is as wide as a dialog of the app also in the classic Outlook for Windows, which reads no max-width", () => {
    const written = renderMail(registrationCode, "nl", appUrl).html;
    const width = Number.parseInt(look.scale["dialog-width"], 10);
    const opening = `<!--[if mso]><table role="presentation" width="${String(width)}" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding: ${look.scale["space-6"]} 0;"><![endif]-->`;
    const closing = "<!--[if mso]></td></tr></table><![endif]-->";
    expect(written.split("<!--[if mso]>")).toHaveLength(3);
    expect(written.split("<![endif]-->")).toHaveLength(3);
    const from = written.indexOf(opening);
    expect(from).toBeGreaterThan(-1);
    expect(written.indexOf(`max-width: ${look.scale["dialog-width"]};`)).toBeGreaterThan(from);
    expect(written.indexOf('class="mail-muted"')).toBeGreaterThan(from);
    expect(written.indexOf(closing)).toBeGreaterThan(written.indexOf('class="mail-muted"'));
  });
});

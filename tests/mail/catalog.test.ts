// The catalogue of the mails, as the gallery of the web app shows its
// blocks: every kind of mail in every language, light and dark side by side,
// and an .eml of each to open in a mail program. It is written to a folder
// of its own, never into the repository.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { locales } from "@turfer/core";
import { afterEach, describe, expect, it } from "vitest";
import { samples, writeCatalog } from "../../apps/server/src/mail/catalog.ts";
import { mailTexts } from "../../apps/server/src/mail/texts.ts";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("the catalogue of the mails", () => {
  it("writes one page with every kind of mail in every language, light and dark side by side", async () => {
    const folder = mkdtempSync(join(tmpdir(), "turfer-mail-catalog-"));
    folders.push(folder);
    const { index } = await writeCatalog(folder);

    const page = readFileSync(index, "utf8");
    const kinds = Object.keys(samples);
    expect(kinds).toEqual(["registration_code"]);
    for (const locale of locales) expect(page, locale).toContain(mailTexts[locale].registrationCode.subject);
    expect(page.match(/<iframe /g)).toHaveLength(kinds.length * locales.length * 2);
    // The dark column shows the dark theme as a mail program that asks for
    // it would: its rules for prefers-color-scheme, without the question. The
    // light column stays light whatever theme the browser of the viewer is
    // in: those rules are off there.
    expect(page.split("@media all {")).toHaveLength(kinds.length * locales.length + 1);
    expect(page.split("@media not all {")).toHaveLength(kinds.length * locales.length + 1);
    expect(page).not.toContain("prefers-color-scheme");
  });

  it("writes an .eml of each mail, with the picture inside it, to open in Outlook or Apple Mail", async () => {
    const folder = mkdtempSync(join(tmpdir(), "turfer-mail-catalog-"));
    folders.push(folder);
    const { mails } = await writeCatalog(folder);

    expect(mails.map((mail) => mail.slice(folder.length + 1)).sort()).toEqual(locales.map((locale) => `registration_code-${locale}.eml`).sort());
    expect(readdirSync(folder).sort()).toEqual(["index.html", ...locales.map((locale) => `registration_code-${locale}.eml`)].sort());
    for (const mail of mails) {
      const raw = readFileSync(mail, "utf8");
      expect(raw, mail).toMatch(/^Content-ID: <turfer-wordmark>$/m);
      expect(raw, mail).toMatch(/^Subject: /m);
      expect(raw, mail).toMatch(/^Content-Type: text\/html/m);
    }
  });
});

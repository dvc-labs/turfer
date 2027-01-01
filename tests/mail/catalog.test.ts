// The catalogue of the mails, as the gallery of the web app shows its
// blocks: every kind of mail in every language, light and dark side by side,
// and an .eml of each to open in a mail program. It is written to a folder
// of its own, never into the repository, and is not in the image.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { locales } from "@turfer/core";
import { afterEach, describe, expect, it } from "vitest";
import { samples, writeCatalog } from "../../apps/server/catalog/catalog.ts";
import { mailTexts } from "../../apps/server/src/mail/texts.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});
const newFolder = () => {
  const folder = mkdtempSync(join(tmpdir(), "turfer-mail-catalog-test-"));
  folders.push(folder);
  return folder;
};
const kinds = Object.keys(samples);
const each = kinds.flatMap((kind) => locales.map((locale) => `${kind}-${locale}`));

describe("the catalogue of the mails", () => {
  it("writes one page with every kind of mail in every language, light and dark side by side, each a page of its own", async () => {
    const folder = newFolder();
    const { index } = await writeCatalog(folder);

    const page = readFileSync(index, "utf8");
    expect(kinds).toEqual(["registration_code"]);
    for (const locale of locales) expect(page, locale).toContain(mailTexts[locale].registrationCode.subject);
    expect(page.match(/<iframe /g)).toHaveLength(each.length * 2);
    for (const name of each) {
      expect(page).toContain(`src="${name}-light.html"`);
      expect(page).toContain(`src="${name}-dark.html"`);
    }
    // No markup is put into a page as text (CLAUDE.md, the first hard rule).
    expect(page).not.toMatch(/srcdoc/i);
  });

  // The dark page shows the dark theme as a mail program that asks for it
  // would: its rules for prefers-color-scheme, without the question. The
  // light page stays light whatever theme the browser of the viewer is in.
  it("shows the light page light and the dark page dark, whatever theme the browser is in", async () => {
    const folder = newFolder();
    await writeCatalog(folder);

    for (const name of each) {
      const light = readFileSync(join(folder, `${name}-light.html`), "utf8");
      const dark = readFileSync(join(folder, `${name}-dark.html`), "utf8");
      expect(light, name).toContain("@media not all {");
      expect(dark, name).toContain("@media all {");
      expect(light + dark, name).not.toContain("prefers-color-scheme");
      expect(light, name).not.toContain("cid:");
    }
  });

  it("writes an .eml of each mail, with the picture inside it, to open in Outlook or Apple Mail", async () => {
    const folder = newFolder();
    const { mails } = await writeCatalog(folder);

    expect(mails.map((mail) => mail.slice(folder.length + 1)).sort()).toEqual(each.map((name) => `${name}.eml`).sort());
    expect(readdirSync(folder).sort()).toEqual(["index.html", ...each.flatMap((name) => [`${name}.eml`, `${name}-light.html`, `${name}-dark.html`])].sort());
    for (const mail of mails) {
      const raw = readFileSync(mail, "utf8");
      expect(raw, mail).toMatch(/^Content-ID: <turfer-wordmark>$/m);
      expect(raw, mail).toMatch(/^Subject: /m);
      expect(raw, mail).toMatch(/^Content-Type: text\/html/m);
    }
  });

  // A folder that is named may hold files of someone else: the catalogue
  // writes a file only where none is, and follows no link (the architecture
  // review of CodeRabbit on turfer#120).
  it("overwrites no file in a folder it is given, and stops there", async () => {
    const folder = newFolder();
    writeFileSync(join(folder, "index.html"), "mine");

    await expect(writeCatalog(folder)).rejects.toThrow();
    expect(readFileSync(join(folder, "index.html"), "utf8")).toBe("mine");
  });

  it("follows no link in a folder it is given", async () => {
    const folder = newFolder();
    const elsewhere = join(newFolder(), "elsewhere.txt");
    writeFileSync(elsewhere, "mine");
    symlinkSync(elsewhere, join(folder, "registration_code-nl.eml"));

    await expect(writeCatalog(folder)).rejects.toThrow();
    expect(readFileSync(elsewhere, "utf8")).toBe("mine");
  });

  it("refuses a named folder that holds files already, and says to name a new or empty one", () => {
    const folder = newFolder();
    writeFileSync(join(folder, "notes.txt"), "mine");
    const result = spawnSync(process.execPath, ["apps/server/catalog/write-catalog.ts", folder], { cwd: root, encoding: "utf8" });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("new or empty folder");
    expect(readdirSync(folder)).toEqual(["notes.txt"]);
  });

  // Without a folder, each run gets a new folder of its own in the system's
  // temporary folder, never one of a fixed name that another could prepare.
  it("writes to a new folder of its own each time it is not given one", () => {
    const folderOf = () => {
      const result = spawnSync(process.execPath, ["apps/server/catalog/write-catalog.ts"], { cwd: root, encoding: "utf8" });
      expect(result.status, result.stderr).toBe(0);
      const index = /The catalogue of the mails: (.+index\.html)/.exec(result.stdout)?.[1] ?? "";
      const folder = index.slice(0, -"/index.html".length);
      folders.push(folder);
      return folder;
    };
    const [first, second] = [folderOf(), folderOf()];
    expect(first.startsWith(join(tmpdir(), "turfer-mail-catalog-"))).toBe(true);
    expect(second).not.toBe(first);
  });
});

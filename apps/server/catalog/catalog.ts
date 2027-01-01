// The catalogue of the mails, as the gallery of the web app shows its blocks
// (apps/web/gallery): every kind of mail in every language, light and dark
// side by side, and an .eml of each to open in a mail program such as
// Outlook or Apple Mail. npm run mail:catalog writes it to a folder of its
// own and says where (write-catalog.ts), never over a file that is there;
// nothing of it is kept in the repository, and it is not in the image: the image copies only
// apps/server/src. A new kind of mail gets a sample here: the type asks for
// one of every kind.
//
// Each mail is a page of its own, light and dark, beside index.html, which
// shows them by their address: no markup is put into a page as text
// (CLAUDE.md, the first hard rule).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { locales } from "@turfer/core";
import { createTransport } from "nodemailer";
import { html, wordmark } from "../src/mail/blocks.ts";
import { type MailContent, renderMail } from "../src/mail/templates.ts";

export const samples: { [Kind in MailContent["kind"]]: Extract<MailContent, { kind: Kind }> } = {
  registration_code: { kind: "registration_code", code: "482915", minutes: 10 },
};

// Addresses that lead nowhere, reserved for examples.
const appUrl = "https://turfer.example";
const from = "noreply@turfer.example";
const to = "invented.person@example.com";

// In a browser the picture inside the mail has no cid to come from: the page
// carries it in itself.
const inPage = (written: string) => written.replaceAll(`cid:${wordmark.cid}`, `data:${wordmark.contentType};base64,${wordmark.content.toString("base64")}`);

// The dark theme as a mail program that asks for it shows it: its rules for
// prefers-color-scheme, without the question; and the light theme with those
// rules off, whatever theme the browser of the viewer is in.
const darkQuestion = "@media (prefers-color-scheme: dark) {";
const inDark = (written: string) => written.replace(darkQuestion, "@media all {");
const inLight = (written: string) => written.replace(darkQuestion, "@media not all {");

// A file is written only where none is, and no link is followed: a folder
// that is named may hold files of someone else (the architecture review of
// CodeRabbit on turfer#120). The first file that is there stops the run.
const writeNew = (path: string, data: string | Buffer) => writeFileSync(path, data, { flag: "wx" });

// The mail as it leaves, headers, text, HTML and picture, in one file.
const composer = createTransport({ streamTransport: true, buffer: true, newline: "unix", disableFileAccess: true, disableUrlAccess: true });

export async function writeCatalog(folder: string): Promise<{ index: string; mails: string[] }> {
  const sections: string[] = [];
  const mails: string[] = [];
  for (const sample of Object.values(samples)) {
    for (const locale of locales) {
      const written = renderMail(sample, locale, appUrl);
      const name = `${sample.kind}-${locale}`;
      const sent = (await composer.sendMail({
        from: { name: written.fromName, address: from },
        to,
        subject: written.subject,
        text: written.text,
        html: written.html,
        attachments: written.attachments,
      })) as { message: Buffer };
      const mail = join(folder, `${name}.eml`);
      writeNew(mail, sent.message);
      mails.push(mail);
      writeNew(join(folder, `${name}-light.html`), inLight(inPage(written.html)));
      writeNew(join(folder, `${name}-dark.html`), inDark(inPage(written.html)));
      sections.push(
        html`<section>
<h2>${sample.kind} · ${locale} · ${written.subject}</h2>
<div class="pair">
<iframe title="${written.subject}, light" src="${name}-light.html"></iframe>
<iframe title="${written.subject}, dark" src="${name}-dark.html"></iframe>
</div>
</section>`,
      );
    }
  }
  const index = join(folder, "index.html");
  // Each section is escaped by html already; they are only put together.
  writeNew(
    index,
    [
      `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>The mails of Turfer</title>
<style>
body { margin: 24px; font-family: system-ui, sans-serif; }
.pair { display: flex; flex-wrap: wrap; gap: 16px; }
iframe { width: 600px; height: 720px; border: 1px solid #CED2D5; }
</style>
</head>
<body>
<h1>The mails of Turfer</h1>
<p>Every kind of mail in every language, light and dark. The .eml files beside this page open in a mail program.</p>`,
      ...sections,
      `</body>
</html>
`,
    ].join("\n"),
  );
  return { index, mails };
}

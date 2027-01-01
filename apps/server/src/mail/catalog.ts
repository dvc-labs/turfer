// The catalogue of the mails, as the gallery of the web app shows its blocks
// (apps/web/gallery): every kind of mail in every language, light and dark
// side by side, and an .eml of each to open in a mail program such as
// Outlook or Apple Mail. npm run mail:catalog writes it to a folder of its
// own and says where (write-catalog.ts); nothing of it is kept in the
// repository. A new kind of mail gets a sample here: the type asks for one
// of every kind.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { locales } from "@turfer/core";
import { createTransport } from "nodemailer";
import { html, Markup, wordmark } from "./blocks.ts";
import { type MailContent, renderMail } from "./templates.ts";

export const samples: { [Kind in MailContent["kind"]]: Extract<MailContent, { kind: Kind }> } = {
  registration_code: { kind: "registration_code", code: "482915", minutes: 10 },
};

// Addresses that lead nowhere, reserved for examples.
const appUrl = "https://turfer.example";
const from = "noreply@turfer.example";
const to = "invented.person@example.com";

// In a browser the picture inside the mail has no cid to come from: the
// catalogue carries it in the page itself.
const inPage = (written: string) => written.replaceAll(`cid:${wordmark.cid}`, `data:${wordmark.contentType};base64,${wordmark.content.toString("base64")}`);

// The dark theme as a mail program that asks for it shows it: its rules for
// prefers-color-scheme, without the question; and the light theme with those
// rules off, whatever theme the browser of the viewer is in.
const darkQuestion = "@media (prefers-color-scheme: dark) {";
const inDark = (written: string) => written.replace(darkQuestion, "@media all {");
const inLight = (written: string) => written.replace(darkQuestion, "@media not all {");

// The mail as it leaves, headers, text, HTML and picture, in one file.
const composer = createTransport({ streamTransport: true, buffer: true, newline: "unix", disableFileAccess: true, disableUrlAccess: true });

export async function writeCatalog(folder: string): Promise<{ index: string; mails: string[] }> {
  const sections: string[] = [];
  const mails: string[] = [];
  for (const sample of Object.values(samples)) {
    for (const locale of locales) {
      const written = renderMail(sample, locale, appUrl);
      const sent = (await composer.sendMail({
        from: { name: written.fromName, address: from },
        to,
        subject: written.subject,
        text: written.text,
        html: written.html,
        attachments: written.attachments,
      })) as { message: Buffer };
      const file = join(folder, `${sample.kind}-${locale}.eml`);
      writeFileSync(file, sent.message);
      mails.push(file);
      sections.push(
        html`<section>
<h2>${sample.kind} · ${locale} · ${written.subject}</h2>
<div class="pair">
<iframe title="${written.subject}, light" srcdoc="${inLight(inPage(written.html))}"></iframe>
<iframe title="${written.subject}, dark" srcdoc="${inDark(inPage(written.html))}"></iframe>
</div>
</section>`,
      );
    }
  }
  const index = join(folder, "index.html");
  writeFileSync(
    index,
    html`<!doctype html>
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
<p>Every kind of mail in every language, light and dark. The .eml files beside this page open in a mail program.</p>
${new Markup(sections.join("\n"))}
</body>
</html>
`,
  );
  return { index, mails };
}

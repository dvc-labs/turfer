// The mail module against a real mail server: Mailpit, on this machine as in
// CI (compose.dev.yml; ci.yml starts it before the checks). Every mail of a
// test goes to an address of its own, so that tests running side by side
// never read each other's mail. Nothing leaves this machine.
import { randomUUID } from "node:crypto";
import { locales } from "@turfer/core";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createLogger } from "../../apps/server/src/logger.ts";
import { createMailer } from "../../apps/server/src/mail/mailer.ts";
import { mailTexts } from "../../apps/server/src/mail/texts.ts";
import { smtpTransport } from "../../apps/server/src/mail/transport.ts";
import { testConfig } from "../config-fixture.ts";
import { expectCleanLog } from "../http/log-catcher.ts";

// Mailpit's own API, on this machine only.
const mailpit = "http://127.0.0.1:8025/api/v1";

interface Found {
  ID: string;
  MessageID: string;
}
interface Message {
  Subject: string;
  From: { Name: string; Address: string };
  To: { Name: string; Address: string }[];
  Bcc: { Address: string }[];
  Text: string;
  HTML: string;
  Inline: { ContentID: string; ContentType: string }[];
  Attachments: unknown[];
}

const unreachable = "Mailpit does not answer on 127.0.0.1:8025: start it with docker compose -f compose.dev.yml up -d mailpit";

async function ask<T>(path: string): Promise<T> {
  const answer = await fetch(`${mailpit}${path}`).catch(() => {
    throw new Error(unreachable);
  });
  if (!answer.ok) throw new Error(`Mailpit answered ${String(answer.status)}`);
  return (await answer.json()) as T;
}

// The mails Mailpit holds for one recipient.
const mailsTo = async (address: string) => (await ask<{ messages: Found[] }>(`/search?query=${encodeURIComponent(`to:"${address}"`)}`)).messages;
const message = (found: Found) => ask<Message>(`/message/${found.ID}`);
const headers = (found: Found) => ask<Record<string, string[]>>(`/message/${found.ID}/headers`);

const newAddress = () => `mail-${randomUUID()}@example.com`;
const code = "482915";
const lines: string[] = [];
const mailer = createMailer({ config: testConfig(), log: createLogger({ write: (line) => void lines.push(line) }) });

afterAll(() => mailer.close());

describe("the mail module, through Mailpit", () => {
  it.each(locales)("delivers the mail with the code of a registration in %s: subject, sender, recipient, the code, and the picture inside the mail", async (locale) => {
    const address = newAddress();
    await expect(mailer.send({ kind: "registration_code", to: address, locale, code, minutes: 10 })).resolves.toBe("sent");

    const found = await mailsTo(address);
    expect(found).toHaveLength(1);
    const mail = await message(found[0] as Found);
    expect(mail.Subject).toBe(mailTexts[locale].registrationCode.subject);
    expect(mail.From).toEqual({ Name: mailTexts[locale].from, Address: testConfig().MAIL_FROM });
    expect(mail.To.map((to) => to.Address)).toEqual([address]);
    expect(mail.Text).toContain(code);
    expect(mail.HTML).toContain(code);
    expect(mail.HTML).toContain('src="cid:turfer-wordmark"');
    expect(mail.Inline.map((part) => [part.ContentID, part.ContentType])).toEqual([["turfer-wordmark", "image/png"]]);
    expect(mail.Attachments).toEqual([]);
  });

  it("names in its line of the log the message id that Mailpit holds, without the domain, and never the address or the code", async () => {
    const address = newAddress();
    const before = lines.length;
    await mailer.send({ kind: "registration_code", to: address, locale: "nl", code, minutes: 10 });
    const [found] = await mailsTo(address);
    const written = lines.slice(before).map((line) => JSON.parse(line) as Record<string, unknown>);

    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ event: "mail", kind: "registration_code", locale: "nl", outcome: "sent" });
    expect(`${String(written[0]?.["message_id"])}@${testConfig().MAIL_FROM.split("@")[1] ?? ""}`).toBe(found?.MessageID);
    expectCleanLog(lines.slice(before), { addresses: [address], codes: [code] });
  });

  // nodemailer turns a line break in a header into a space, and the mail
  // module never hands it a header that is written as it is (prepared).
  it("adds no header and no recipient from a line break in its subject", async () => {
    const address = newAddress();
    const other = newAddress();
    const transport = smtpTransport(testConfig());
    try {
      await transport.sendMail({
        from: { name: "Turfer", address: testConfig().MAIL_FROM },
        to: address,
        subject: `Je code voor Turfer\r\nBcc: ${other}`,
        text: "Een test.",
        html: "<p>Een test.</p>",
        attachments: [],
        signal: AbortSignal.timeout(5_000),
      });
    } finally {
      transport.close();
    }

    const [found] = await mailsTo(address);
    const written = await headers(found as Found);
    expect(Object.keys(written)).not.toContain("Bcc");
    expect(written["Subject"]).toHaveLength(1);
    expect(await mailsTo(other)).toEqual([]);
  });

  // With a logger the package writes every recipient, with debug every mail
  // (accounts.md in turfer-ops, "De mailmodule logt bijna niets").
  it("prints nothing of its own while it sends: the logging of the mail package is off", async () => {
    const printed = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "debug")];
    const written = [vi.spyOn(process.stdout, "write"), vi.spyOn(process.stderr, "write")];
    try {
      await expect(mailer.send({ kind: "registration_code", to: newAddress(), locale: "nl", code, minutes: 10 })).resolves.toBe("sent");
      for (const spy of [...printed, ...written]) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of [...printed, ...written]) spy.mockRestore();
    }
  });
});

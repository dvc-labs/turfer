// The mail module as the rest of the server uses it: one mail in, written
// out in the language of the account and posted on its lane; and the
// transport to the mail service, with TLS from the start on port 465, a pool
// no larger than the places of the postbox, time-outs inside the deadline of
// a send, one try, and the logging of the mail package off (accounts.md in
// turfer-ops, "Wat een buitenstaander uitlokt, is begrensd" and "De
// mailmodule logt bijna niets").
import { describe, expect, it } from "vitest";
import { createLogger } from "../../apps/server/src/logger.ts";
import { createMailer } from "../../apps/server/src/mail/mailer.ts";
import { type MailTransport, type TransportMessage, postboxBounds } from "../../apps/server/src/mail/postbox.ts";
import { mailTexts } from "../../apps/server/src/mail/texts.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { transportOptions } from "../../apps/server/src/mail/transport.ts";
import { inventedEnv, testConfig } from "../config-fixture.ts";
import { expectCleanLog } from "../http/log-catcher.ts";

const address = "invented.person@example.com";
const code = "482915";

function fakeTransport() {
  const sent: TransportMessage[] = [];
  const transport: MailTransport = {
    sendMail: (message) => {
      sent.push(message);
      return Promise.resolve({ messageId: "<a1b2c3.invented@example.com>" });
    },
    close: () => undefined,
  };
  return { transport, sent };
}

function mailerWith(lines: string[] = []) {
  const fake = fakeTransport();
  const mailer = createMailer({ config: testConfig(), log: createLogger({ write: (line) => void lines.push(line) }), transport: fake.transport });
  return { mailer, ...fake };
}

describe("the mail module", () => {
  it("writes a mail in the language of the account, from Turfer at MAIL_FROM, and posts it", async () => {
    const { mailer, sent } = mailerWith();
    await expect(mailer.send({ kind: "registration_code", to: address, locale: "fr", code, minutes: 10 })).resolves.toBe("sent");

    expect(sent).toHaveLength(1);
    const [mail] = sent;
    expect(mail?.from).toEqual({ name: mailTexts.fr.from, address: testConfig().MAIL_FROM });
    expect(mail?.to).toBe(address);
    expect(mail?.subject).toBe(mailTexts.fr.registrationCode.subject);
    expect(mail?.text).toContain(code);
    expect(mail?.html).toContain(code);
    expect(mail?.attachments.map((picture) => picture.cid)).toEqual(["turfer-wordmark"]);
  });

  it.each([
    ["a recipient with a line break and a second header", { to: `${address}\r\nBcc: another@example.com` }],
    ["two recipients", { to: `${address}, another@example.com` }],
    ["a recipient of 255 characters", { to: `${"a".repeat(243)}@example.com` }],
    ["no recipient", { to: "" }],
    ["a code of five digits", { code: "48291" }],
    ["a code that is no digits", { code: "48291x" }],
    ["a validity of no minutes", { minutes: 0 }],
    ["a language Turfer does not write", { locale: "es" }],
  ])("sends nothing with %s, and says only that it refused it", async (_, broken) => {
    const lines: string[] = [];
    const { mailer, sent } = mailerWith(lines);
    const mail = { kind: "registration_code", to: address, locale: "nl", code, minutes: 10, ...broken };
    await expect(mailer.send(mail as Parameters<typeof mailer.send>[0])).resolves.toBe("refused");

    expect(sent).toEqual([]);
    const written = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(written).toMatchObject([{ event: "mail", kind: "registration_code", outcome: "refused" }]);
    // Only these fields, whatever the logger would mask.
    expect(Object.keys(written[0] ?? {}).sort()).toEqual(["event", "kind", "level", "module", "msg", "outcome", "time"]);
    expectCleanLog(lines, { addresses: [address, "another@example.com"], codes: [code, mail.code] });
  });

  // The types allow neither, but the mail module never throws, and its line
  // holds nothing that its caller wrote in freely.
  it.each([
    ["no mail at all", null],
    ["a kind it does not know, as long as it likes", { kind: "x".repeat(300), to: address, locale: "nl", code, minutes: 10 }],
  ])("refuses %s without throwing, and names no kind it does not know", async (_, asked) => {
    const lines: string[] = [];
    const { mailer, sent } = mailerWith(lines);
    await expect(mailer.send(asked as unknown as Parameters<typeof mailer.send>[0])).resolves.toBe("refused");
    expect(sent).toEqual([]);
    expect(lines.map((line) => JSON.parse(line) as Record<string, unknown>)).toMatchObject([{ event: "mail", kind: null, outcome: "refused" }]);
  });

  it("posts a code on the lane of codes, never on the place kept for notices", async () => {
    const held: (() => void)[] = [];
    const transport: MailTransport = {
      sendMail: () =>
        new Promise((resolve) => {
          held.push(() => resolve({ messageId: "<x@example.com>" }));
        }),
      close: () => undefined,
    };
    const mailer = createMailer({ config: testConfig(), log: createLogger({ write: () => undefined }), transport });
    for (let i = 0; i < 3; i++) void mailer.send({ kind: "registration_code", to: address, locale: "nl", code, minutes: 10 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(mailer.load()).toEqual({ codes: { running: 2, waiting: 1 }, notices: { running: 0, waiting: 0 } });
    for (const release of held) release();
  });
});

describe("the transport to the mail service", () => {
  const production = loadConfig({
    ...inventedEnv,
    NODE_ENV: "production",
    APP_URL: "https://turfer.example",
    ADMIN_URL: "https://admin.turfer.example",
    SMTP_HOST: "smtp.mail.example",
    SMTP_PORT: "465",
    SMTP_USER: "invented-user",
    SMTP_PASSWORD: "invented-password",
  });

  it("opens TLS from the start on port 465, logs in, and sets no option of its own for TLS", () => {
    const options = transportOptions(production);
    expect(options).toMatchObject({ host: "smtp.mail.example", port: 465, secure: true, auth: { user: "invented-user", pass: "invented-password" } });
    // Node's own checks of the certificate: no tls, no way past STARTTLS.
    for (const weaker of ["tls", "ignoreTLS", "opportunisticTLS", "requireTLS", "servername"]) expect(options, weaker).not.toHaveProperty(weaker);
  });

  it("asks Mailpit on this machine for no login and no TLS", () => {
    const options = transportOptions(testConfig());
    expect(options).toMatchObject({ host: "127.0.0.1", port: 1025, secure: false });
    expect(options).not.toHaveProperty("auth");
    expect(options).not.toHaveProperty("requireTLS");
  });

  // A login on another port than 465, outside production, goes over TLS
  // all the same: the connection must be upgraded with STARTTLS, or nothing
  // is sent, so that nobody on the path can strip STARTTLS and read the
  // password (the attack of GHSA-66j7-cqp9-q65m on nodemailer).
  it("asks TLS through STARTTLS as soon as it logs in on another port than 465", () => {
    const options = transportOptions(loadConfig({ ...inventedEnv, SMTP_HOST: "smtp.mail.example", SMTP_PORT: "2587", SMTP_USER: "invented-user", SMTP_PASSWORD: "invented-password" }));
    expect(options).toMatchObject({ port: 2587, secure: false, requireTLS: true, auth: { user: "invented-user" } });
  });

  it("keeps a pool no larger than the places of the postbox, tries a mail once, and has its time-outs inside the deadline of a send", () => {
    const options = transportOptions(production);
    expect(options).toMatchObject({ pool: true, maxConnections: postboxBounds.codes.atOnce + postboxBounds.notices.atOnce, maxRequeues: 0 });
    for (const timeout of ["connectionTimeout", "greetingTimeout", "socketTimeout", "dnsTimeout"] as const) {
      expect(options[timeout], timeout).toBeGreaterThan(0);
      expect(options[timeout], timeout).toBeLessThan(postboxBounds.sendMs);
    }
  });

  // A connection it closes goes within a second, also when the service
  // never closes its side: otherwise the mail package keeps its socket 5 s,
  // beyond the places of the pool (CodeRabbit on turfer#117, second round;
  // Beslissingen 2027-01-01).
  it("lets a socket it closes go within a second", () => {
    expect(transportOptions(production)).toMatchObject({ socketCloseTimeout: 1_000 });
  });

  it("keeps the logging of the mail package off, and never lets a mail read a file or an address", () => {
    expect(transportOptions(production)).toMatchObject({ logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true });
  });
});

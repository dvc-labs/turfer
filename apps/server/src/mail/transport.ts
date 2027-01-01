// The connection to the mail service, through the mail package (nodemailer,
// pinned exactly, outside the group of Dependabot: it sees the password of
// the mail service and every mail to a Turfer; dependencies.md in
// turfer-ops). Behind this one function, so that another service, over SMTP
// or its own API, can take over without touching the rest of the mail
// module.
//
// - TLS from the start on port 465, which config.ts asks in production, with
//   the certificate checked as Node checks it: no option of TLS is set here,
//   and lint refuses one that weakens it (tests/lint.test.ts). Locally
//   Mailpit speaks neither TLS nor a login.
// - A pool of as many connections as the postbox has places (postbox.ts), so
//   that the pool's own queue, which has no end, never holds more than the
//   postbox lets through.
// - Every time-out inside the deadline of a send, and no second try: a mail
//   whose connection closes is not sent again (maxRequeues 0).
// - The logging of the package off, also locally: with a logger it writes
//   the address of every recipient, with debug the whole mail (accounts.md,
//   "De mailmodule logt bijna niets"). A mail never reads a file or an
//   address of its own.
import { type SMTPPoolOptions, createTransport } from "nodemailer";
import type { Config } from "../config.ts";
import { mailPortWithTls } from "../config.ts";
import { type MailTransport, postboxBounds } from "./postbox.ts";

export type MailSettings = Pick<Config, "SMTP_HOST" | "SMTP_PORT" | "SMTP_USER" | "SMTP_PASSWORD">;

export function transportOptions(config: MailSettings): SMTPPoolOptions & { pool: true } {
  return {
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === mailPortWithTls,
    ...(config.SMTP_USER === undefined ? {} : { auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD ?? "" } }),
    pool: true,
    maxConnections: postboxBounds.codes.atOnce + postboxBounds.notices.atOnce,
    maxMessages: 100,
    maxRequeues: 0,
    dnsTimeout: 5_000,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}

export function smtpTransport(config: MailSettings): MailTransport {
  const transporter = createTransport(transportOptions(config));
  return {
    sendMail: (message) => transporter.sendMail(message),
    close: () => transporter.close(),
  };
}

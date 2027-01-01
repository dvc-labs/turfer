// The mail module, as the rest of the server uses it (a shared module since
// step 4.1): one mail in, checked, written out in the language of the
// account (templates.ts) and posted on its lane (postbox.ts). It never
// throws and never waits on its caller: a registration sends its code in
// the background, and its answer is the same whatever became of the mail.
// What became of it is in one line of the log, without the address.
//
// The code of a registration arrives with step 4.2, which turns it on and
// ties it to the registration; until then only the command for a test mail
// sends one (send-test-mail.ts). The notices of step 4.4 get their own lane.
import { EmailAddress, Locale } from "@turfer/core";
import type { Logger } from "pino";
import { z } from "zod";
import type { Config } from "../config.ts";
import { type Lane, type MailTransport, type PostOutcome, type Postbox, type PostboxBounds, createPostbox } from "./postbox.ts";
import { type MailContent, renderMail } from "./templates.ts";
import { smtpTransport } from "./transport.ts";

// A mail as the server asks for it. The recipient is one address, checked
// with the schema of a registration, so that nothing but an address reaches
// a header; the code is its six digits.
const Mail = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("registration_code"),
    to: EmailAddress,
    locale: Locale,
    code: z.string().regex(/^\d{6}$/),
    minutes: z.int().min(2).max(60),
  }),
]);
export type Mail = z.infer<typeof Mail>;

// The lane of each kind: a code anyone can ask for goes with the codes.
const lanes: Record<Mail["kind"], Lane> = { registration_code: "codes" };

export type MailOutcome = PostOutcome | "refused";

export interface Mailer {
  send(mail: Mail): Promise<MailOutcome>;
  load: Postbox["load"];
  close(): Promise<void>;
}

export interface MailerSetup {
  config: Pick<Config, "SMTP_HOST" | "SMTP_PORT" | "SMTP_USER" | "SMTP_PASSWORD" | "MAIL_FROM" | "APP_URL">;
  log: Logger;
  // The connection to the mail service; a test brings its own.
  transport?: MailTransport;
  bounds?: PostboxBounds;
}

export function createMailer({ config, log, transport = smtpTransport(config), bounds }: MailerSetup): Mailer {
  const postbox = createPostbox({ transport, log, ...(bounds ? { bounds } : {}) });
  const mail = log.child({ module: "mail" });
  return {
    load: () => postbox.load(),
    close: () => postbox.close(),
    async send(asked) {
      // Its line names the kind only if it is one of Turfer's: nothing that
      // its caller wrote in freely, and no throw for what is no mail at all.
      const refused = () => {
        const kind: unknown = typeof asked === "object" && asked !== null ? (asked as { kind?: unknown }).kind : undefined;
        mail.warn({ event: "mail", kind: typeof kind === "string" && Object.hasOwn(lanes, kind) ? kind : null, outcome: "refused" }, "A mail that is no mail of Turfer was refused");
        return "refused" as const;
      };
      const checked = Mail.safeParse(asked);
      if (!checked.success) return refused();
      const { to, locale, ...content } = checked.data;
      // A mail that cannot be written out, as one with a link that does not
      // start with APP_URL, is refused too: never a throw in the background.
      let written;
      try {
        written = renderMail(content satisfies MailContent, locale, config.APP_URL);
      } catch {
        return refused();
      }
      return postbox.post(lanes[content.kind], {
        kind: content.kind,
        locale,
        from: { name: written.fromName, address: config.MAIL_FROM },
        to,
        subject: written.subject,
        text: written.text,
        html: written.html,
        attachments: written.attachments,
      });
    },
  };
}

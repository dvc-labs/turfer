// The mail module never throws at whoever posts a mail, also when writing
// the mail out fails, as when a template holds a link that does not start
// with APP_URL: the mail is refused and its line says so. A mail goes in
// the background, so a throw there would end the server (crash.ts).
import { describe, expect, it, vi } from "vitest";
import { createLogger } from "../../apps/server/src/logger.ts";
import { createMailer } from "../../apps/server/src/mail/mailer.ts";
import type { MailTransport } from "../../apps/server/src/mail/postbox.ts";
import { testConfig } from "../config-fixture.ts";

vi.mock("../../apps/server/src/mail/templates.ts", () => ({
  renderMail: () => {
    throw new Error("A mail may only link to Turfer itself");
  },
}));

describe("the mail module, when writing a mail out fails", () => {
  it("refuses the mail, sends nothing, and says only that it refused it", async () => {
    const lines: string[] = [];
    const sendMail = vi.fn<MailTransport["sendMail"]>();
    const mailer = createMailer({ config: testConfig(), log: createLogger({ write: (line) => void lines.push(line) }), transport: { sendMail, close: () => undefined } });

    await expect(mailer.send({ kind: "registration_code", to: "invented.person@example.com", locale: "nl", code: "482915", minutes: 10 })).resolves.toBe("refused");
    expect(sendMail).not.toHaveBeenCalled();
    expect(lines.map((line) => JSON.parse(line) as Record<string, unknown>)).toMatchObject([{ event: "mail", kind: "registration_code", outcome: "refused" }]);
  });
});

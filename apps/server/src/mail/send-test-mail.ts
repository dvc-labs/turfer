// One test mail through the mail module, for whoever sets up or changes the
// mail service: after a new key, another port, or a condition on the key
// (keys.md in turfer-ops, "Een testmail sturen"; Beslissingen 2027-01-01).
// It sends the mail with the code of a registration, with a code that is no
// code (000000), to the address typed at its prompt, in the language named
// after it (nl when none is named), through the same queue, time-outs and
// TLS as every mail. Run in the container of the app, whose settings it
// reads:
//   docker exec -it <container> node apps/server/src/mail/send-test-mail.ts fr
// It prints whether the mail went, and its line of the log names the message
// id or the code of what failed: never the address, which stays in the
// terminal where it was typed.
import { createInterface } from "node:readline/promises";
import { Locale } from "@turfer/core";
import { ConfigError, loadConfig } from "../config.ts";
import { createLogger } from "../logger.ts";
import { createMailer } from "./mailer.ts";

async function sendTestMail(): Promise<number> {
  const locale = Locale.safeParse(process.argv[2] ?? "nl");
  if (!locale.success) {
    console.error("Name the language of the mail: nl, fr, de or en.");
    return 2;
  }
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    return 2;
  }
  const asking = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  // Nothing typed before the input ends is no address: the mail module
  // refuses it. In a terminal Ctrl-D or Ctrl-C ends the question; without
  // one readline leaves it open when the input ends, so that end ends it
  // too (CodeRabbit on turfer#117).
  const inputEnded = new AbortController();
  asking.once("close", () => inputEnded.abort());
  const address = (await asking.question("Send a test mail to: ", { signal: inputEnded.signal }).catch(() => "")).trim();
  asking.close();

  const mailer = createMailer({ config, log: createLogger() });
  const outcome = await mailer.send({ kind: "registration_code", to: address, locale: locale.data, code: "000000", minutes: 10 });
  await mailer.close();
  console.log(outcome === "sent" ? "Sent: its line above names the message id." : `Not sent (${outcome}): its line above says why.`);
  return outcome === "sent" ? 0 : 1;
}

process.exitCode = await sendTestMail();

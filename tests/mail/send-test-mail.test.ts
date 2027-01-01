// The command for a test mail, as it runs in the container of the app:
// started with the settings of the app, the address typed at its prompt.
// It sends through Mailpit here, and prints the address nowhere.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { settingsOf } from "../../apps/server/src/config.ts";
import { mailTexts } from "../../apps/server/src/mail/texts.ts";
import { inventedEnv } from "../config-fixture.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const mailpit = "http://127.0.0.1:8025/api/v1";

// The command with only the settings of the app, as in its container: never
// the whole environment of the tests, whose TEST the server refuses.
// Nothing typed (undefined): the input ends before a line, as from a pipe or
// anything else that is no terminal.
async function run(args: string[], typed: string | undefined, settings: Record<string, string> = {}) {
  const command = spawn(process.execPath, ["apps/server/src/mail/send-test-mail.ts", ...args], {
    cwd: root,
    env: { PATH: process.env["PATH"] ?? "", ...settingsOf({ ...inventedEnv, ...settings }) },
  });
  let output = "";
  command.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  command.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
  command.stdin.end(typed === undefined ? "" : `${typed}\n`);
  const [code] = (await once(command, "close")) as [number];
  return { code, output };
}

const newAddress = () => `test-mail-${randomUUID()}@example.com`;

describe("the command for a test mail", () => {
  it("sends the mail of a code that is no code to the address typed, in the language named, and prints no address", async () => {
    const address = newAddress();
    const { code, output } = await run(["fr"], address);

    expect(output).toContain("Sent");
    expect(output).not.toContain(address);
    expect(code).toBe(0);
    const found = (await (await fetch(`${mailpit}/search?query=${encodeURIComponent(`to:"${address}"`)}`)).json()) as { messages: { ID: string }[] };
    expect(found.messages).toHaveLength(1);
    const mail = (await (await fetch(`${mailpit}/message/${found.messages[0]?.ID ?? ""}`)).json()) as { Subject: string; Text: string };
    expect(mail.Subject).toBe(mailTexts.fr.registrationCode.subject);
    expect(mail.Text).toContain("000000");
  });

  it("says that the mail did not go, and why, when the mail service cannot be reached, and prints no address", async () => {
    // A port nothing listens on any more.
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, "close");

    const address = newAddress();
    const { code, output } = await run([], address, { SMTP_PORT: String(port) });

    expect(code).toBe(1);
    expect(output).toContain("Not sent (failed)");
    expect(output).toMatch(/"error":"E[A-Z]+"/);
    expect(output).not.toContain(address);
  });

  it("sends nothing in a language Turfer does not write", async () => {
    const { code, output } = await run(["es"], newAddress());
    expect(code).toBe(2);
    expect(output).toContain("nl, fr, de or en");
  });

  // Without a terminal the question stays open when the input ends, and the
  // command would end in Node's own warning instead of its own words
  // (CodeRabbit on turfer#117).
  it("sends nothing, and says so, when the input ends before an address is typed", async () => {
    const { code, output } = await run([], undefined);
    expect(output).toContain("Not sent (refused)");
    expect(output).not.toContain("unsettled");
    expect(code).toBe(1);
  });

  it("sends nothing to what is no address", async () => {
    const { code, output } = await run([], "not an address");
    expect(code).toBe(1);
    expect(output).toContain("Not sent (refused)");
  });
});

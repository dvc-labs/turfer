// The test that accounts.md in turfer-ops asks of the mail module ("Wat een
// buitenstaander uitlokt, is begrensd"): against a mail service that keeps
// silent, 200 mails each get an outcome within the fixed time, never more
// connections are open than the maximum, and a notice about the security of
// an account still leaves while codes fill their places. Through the real
// mail package, with shorter times than the real ones, so that it runs in a
// moment; postbox.test.ts checks the real numbers.
import { once } from "node:events";
import { type AddressInfo, type Socket, createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createLogger } from "../../apps/server/src/logger.ts";
import { type Envelope, type PostboxBounds, createPostbox } from "../../apps/server/src/mail/postbox.ts";
import { renderMail } from "../../apps/server/src/mail/templates.ts";
import { smtpTransport } from "../../apps/server/src/mail/transport.ts";
import { testConfig } from "../config-fixture.ts";

// A mail service on this machine. The first `silent` connections never say
// a word; every later one speaks just enough SMTP to take a mail.
async function mailService({ silent }: { silent: number }) {
  const open = new Set<Socket>();
  let connections = 0;
  let mostOpen = 0;
  let taken = 0;
  const server = createServer((socket) => {
    connections++;
    open.add(socket);
    mostOpen = Math.max(mostOpen, open.size);
    socket.on("error", () => undefined);
    socket.on("close", () => open.delete(socket));
    if (connections <= silent) return;
    let data = false;
    let buffered = "";
    socket.write("220 invented ESMTP\r\n");
    socket.on("data", (chunk: Buffer) => {
      buffered += chunk.toString("latin1");
      for (let end = buffered.indexOf("\r\n"); end !== -1; end = buffered.indexOf("\r\n")) {
        const line = buffered.slice(0, end);
        buffered = buffered.slice(end + 2);
        if (data) {
          if (line === ".") {
            data = false;
            taken++;
            socket.write("250 2.0.0 Ok: queued\r\n");
          }
          continue;
        }
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === "EHLO" || verb === "HELO") socket.write("250 invented\r\n");
        else if (verb === "DATA") {
          data = true;
          socket.write("354 go on\r\n");
        } else if (verb === "QUIT") socket.end("221 bye\r\n");
        else socket.write("250 Ok\r\n");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    port: (server.address() as AddressInfo).port,
    mostOpen: () => mostOpen,
    taken: () => taken,
    async close() {
      for (const socket of open) socket.destroy();
      server.close();
      await once(server, "close");
    },
  };
}

const closing: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

const written = renderMail({ kind: "registration_code", code: "482915", minutes: 10 }, "nl", testConfig().APP_URL);
const envelope = (kind: string): Envelope => ({
  kind,
  locale: "nl",
  from: { name: written.fromName, address: testConfig().MAIL_FROM },
  to: "invented.person@example.com",
  subject: written.subject,
  text: written.text,
  html: written.html,
  attachments: written.attachments,
});

function postboxAt(port: number, bounds: PostboxBounds) {
  const transport = smtpTransport(testConfig({ SMTP_PORT: String(port) }));
  closing.push(() => transport.close());
  return createPostbox({ transport, log: createLogger({ write: () => undefined }), bounds });
}

describe("the mail module against a mail service that keeps silent", () => {
  it("gives each of 200 codes an outcome within the time of a wait and a send, and opens no more connections than the places of codes", async () => {
    const service = await mailService({ silent: Infinity });
    closing.push(() => service.close());
    const bounds: PostboxBounds = { codes: { atOnce: 2, waiting: 20, waitMs: 300 }, notices: { atOnce: 1, waiting: 20, waitMs: 300 }, sendMs: 600 };
    const postbox = postboxAt(service.port, bounds);

    const started = performance.now();
    const outcomes = await Promise.all(
      Array.from({ length: 200 }, async () => {
        const outcome = await postbox.post("codes", envelope("registration_code"));
        return { outcome, took: performance.now() - started };
      }),
    );

    for (const { took } of outcomes) expect(took).toBeLessThan(bounds.codes.waitMs + bounds.sendMs + 400);
    expect(outcomes.filter(({ outcome }) => outcome === "failed")).toHaveLength(2);
    expect(outcomes.filter(({ outcome }) => outcome === "dropped")).toHaveLength(198);
    expect(outcomes.filter(({ outcome }) => outcome === "sent")).toHaveLength(0);
    expect(service.mostOpen()).toBeLessThanOrEqual(bounds.codes.atOnce);
    expect(postbox.load()).toEqual({ codes: { running: 0, waiting: 0 }, notices: { running: 0, waiting: 0 } });
  });

  it("still sends a notice while codes fill their places and their queue before a silent service", async () => {
    const service = await mailService({ silent: 2 });
    closing.push(() => service.close());
    const bounds: PostboxBounds = { codes: { atOnce: 2, waiting: 20, waitMs: 5_000 }, notices: { atOnce: 1, waiting: 20, waitMs: 5_000 }, sendMs: 5_000 };
    const postbox = postboxAt(service.port, bounds);

    const codes = Array.from({ length: 22 }, () => postbox.post("codes", envelope("registration_code")));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(postbox.post("codes", envelope("registration_code"))).resolves.toBe("dropped");
    expect(postbox.load().codes).toEqual({ running: 2, waiting: 20 });

    const started = performance.now();
    await expect(postbox.post("notices", envelope("invented_notice"))).resolves.toBe("sent");
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(service.taken()).toBe(1);
    expect(service.mostOpen()).toBeLessThanOrEqual(bounds.codes.atOnce + bounds.notices.atOnce);
    void Promise.allSettled(codes);
  });
});

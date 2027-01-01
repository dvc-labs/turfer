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
import { loadConfig } from "../../apps/server/src/config.ts";
import { smtpTransport } from "../../apps/server/src/mail/transport.ts";
import { inventedEnv, testConfig } from "../config-fixture.ts";

// A mail service on this machine. The first `silent` connections never say
// a word; every later one speaks just enough SMTP to take a mail.
// silent: the first connections get no greeting at all. stall: the
// connections after those take the mail and then never say whether they have
// it, in the middle of a delivery. closesItsSide false: a service that keeps
// its side of a connection open after Turfer closed its own, and notices
// only by writing when Turfer let go of the socket.
async function mailService({ silent, auth = false, stall = 0, closesItsSide = true }: { silent: number; auth?: boolean; stall?: number; closesItsSide?: boolean }) {
  const open = new Set<Socket>();
  // Every mail that went out whole and got no answer.
  let stalled = 0;
  // Every command it heard, by its verb.
  const heard: string[] = [];
  let connections = 0;
  let mostOpen = 0;
  let taken = 0;
  const server = createServer({ allowHalfOpen: !closesItsSide }, (socket) => {
    connections++;
    open.add(socket);
    mostOpen = Math.max(mostOpen, open.size);
    socket.on("error", () => undefined);
    socket.on("close", () => open.delete(socket));
    if (!closesItsSide) {
      socket.on("end", () => {
        const still = setInterval(() => socket.write("250 still here\r\n"), 50);
        socket.on("close", () => clearInterval(still));
      });
    }
    if (connections <= silent) return;
    const stalls = connections - silent <= stall;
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
            if (stalls) {
              stalled++;
              continue;
            }
            taken++;
            socket.write("250 2.0.0 Ok: queued\r\n");
          }
          continue;
        }
        const verb = line.slice(0, 4).toUpperCase();
        heard.push(verb);
        // A service that offers a login, and no STARTTLS.
        if (verb === "EHLO" || verb === "HELO") socket.write(auth ? "250-invented\r\n250 AUTH PLAIN\r\n" : "250 invented\r\n");
        else if (verb === "AUTH") socket.write("235 2.7.0 Accepted\r\n");
        // STARTTLS, which it does not offer.
        else if (verb === "STAR") socket.write("502 5.5.1 Unrecognized command\r\n");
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
    openNow: () => open.size,
    connections: () => connections,
    stalled: () => stalled,
    heard: () => heard,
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

function postboxAt(port: number, bounds: PostboxBounds, lines: string[] = []) {
  const transport = smtpTransport(testConfig({ SMTP_PORT: String(port) }));
  closing.push(() => transport.close());
  return createPostbox({ transport, log: createLogger({ write: (line) => void lines.push(line) }), bounds });
}

describe("the mail module against a mail service that keeps silent", () => {
  it("gives each of 200 codes an outcome within the time of a wait and a send, and opens no more connections than the places of codes", async () => {
    const service = await mailService({ silent: Infinity });
    closing.push(() => service.close());
    const bounds: PostboxBounds = { codes: { atOnce: 2, waiting: 20, waitMs: 300 }, notices: { atOnce: 1, waiting: 20, waitMs: 300 }, sendMs: 600 };
    const lines: string[] = [];
    const postbox = postboxAt(service.port, bounds, lines);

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
    // A send that passed its deadline says so in its line: a time-out, not
    // the abort of the mail package that the deadline set off.
    const failed = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line["outcome"] === "failed");
    expect(failed.map((line) => line["error"])).toEqual(["ETIMEDOUT", "ETIMEDOUT"]);
  });

  // The postbox hands its deadline to the mail package as a signal: the
  // package closes the connection then, long before its own time-out for
  // a greeting (10 s), so that a silent service never keeps what a mail
  // that gave up opened.
  it("lets the mail package close the connection of a send at its deadline", async () => {
    const service = await mailService({ silent: Infinity });
    closing.push(() => service.close());
    const bounds: PostboxBounds = { codes: { atOnce: 2, waiting: 20, waitMs: 300 }, notices: { atOnce: 1, waiting: 20, waitMs: 300 }, sendMs: 300 };
    const postbox = postboxAt(service.port, bounds);

    await expect(Promise.all([postbox.post("codes", envelope("registration_code")), postbox.post("codes", envelope("registration_code"))])).resolves.toEqual(["failed", "failed"]);
    expect(service.mostOpen()).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(service.openNow()).toBe(0);
  });

  // Someone on the path who hides STARTTLS from a service that offers a
  // login: the password must never go out in plain text.
  it("sends no login and no mail when a service with a login offers no STARTTLS", async () => {
    const service = await mailService({ silent: 0, auth: true });
    closing.push(() => service.close());
    const transport = smtpTransport(loadConfig({ ...inventedEnv, SMTP_PORT: String(service.port), SMTP_USER: "invented-user", SMTP_PASSWORD: "invented-password" }));
    closing.push(() => transport.close());
    const lines: string[] = [];
    const postbox = createPostbox({ transport, log: createLogger({ write: (line) => void lines.push(line) }), bounds: { codes: { atOnce: 2, waiting: 20, waitMs: 300 }, notices: { atOnce: 1, waiting: 20, waitMs: 300 }, sendMs: 2_000 } });

    await expect(postbox.post("codes", envelope("registration_code"))).resolves.toBe("failed");
    expect(service.heard()).not.toContain("AUTH");
    expect(service.taken()).toBe(0);
    expect((JSON.parse(lines[0] ?? "{}") as Record<string, unknown>)["error"]).toBe("ETLS");
  });

  // The place of a notice holds only as long as the mail package lets go
  // of every send that passed its deadline: a send it kept would hold a
  // connection of the pool, and a notice would wait behind it (CodeRabbit
  // on turfer#117, before the notices of 4.4).
  it("still sends a notice after rounds of codes that passed their deadline, and keeps no connection of theirs", async () => {
    const rounds = 8;
    const service = await mailService({ silent: 2 * rounds });
    closing.push(() => service.close());
    const bounds: PostboxBounds = { codes: { atOnce: 2, waiting: 20, waitMs: 300 }, notices: { atOnce: 1, waiting: 20, waitMs: 300 }, sendMs: 200 };
    const postbox = postboxAt(service.port, bounds);

    for (let round = 0; round < rounds; round++) {
      await expect(Promise.all([postbox.post("codes", envelope("registration_code")), postbox.post("codes", envelope("registration_code"))])).resolves.toEqual(["failed", "failed"]);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(service.openNow()).toBe(0);

    const started = performance.now();
    await expect(postbox.post("notices", envelope("invented_notice"))).resolves.toBe("sent");
    expect(performance.now() - started).toBeLessThan(bounds.sendMs);
    expect(service.taken()).toBe(1);
    expect(service.mostOpen()).toBeLessThanOrEqual(bounds.codes.atOnce);
    expect(service.connections()).toBe(2 * rounds + 1);
  });

  // Closing the pool of the mail package lets a connection that is
  // delivering finish first: the postbox cuts its own sends off at the bound
  // of closing, and the package lets go of their connections (the re-review
  // of the first external review of turfer#117).
  it("lets go of the connections of codes still on their way to a service that stalls in the middle of a delivery, once it closes", async () => {
    const service = await mailService({ silent: 0, stall: Infinity });
    closing.push(() => service.close());
    const transport = smtpTransport(testConfig({ SMTP_PORT: String(service.port) }));
    const lines: string[] = [];
    const postbox = createPostbox({
      transport,
      log: createLogger({ write: (line) => void lines.push(line) }),
      bounds: { codes: { atOnce: 2, waiting: 20, waitMs: 300 }, notices: { atOnce: 1, waiting: 20, waitMs: 300 }, sendMs: 5_000 },
      closeMs: 200,
    });
    const codes = [postbox.post("codes", envelope("registration_code")), postbox.post("codes", envelope("registration_code"))];
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(service.openNow()).toBe(2);

    const started = performance.now();
    await postbox.close();
    expect(performance.now() - started).toBeLessThan(1_000);
    // Settled by the time it closed, not at the deadline of the send (5 s).
    const settled = await Promise.race([Promise.all(codes), new Promise((resolve) => setTimeout(() => resolve("pending"), 50))]);
    expect(settled).toEqual(["failed", "failed"]);
    const failed = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line["outcome"] === "failed");
    expect(failed.map((line) => line["error"])).toEqual(["ECLOSED", "ECLOSED"]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(service.openNow()).toBe(0);
  });

  // Codes that pass their deadline in the middle of a delivery, after their
  // whole mail went out, leave their place in the pool as those that get no
  // greeting do: a notice still goes at once (CodeRabbit on turfer#117,
  // second round, before the notices of 4.4).
  it("still sends a notice after rounds of codes that passed their deadline in the middle of a delivery, and keeps no connection of theirs", async () => {
    const rounds = 8;
    const service = await mailService({ silent: 0, stall: 2 * rounds });
    closing.push(() => service.close());
    const bounds: PostboxBounds = { codes: { atOnce: 2, waiting: 20, waitMs: 300 }, notices: { atOnce: 1, waiting: 20, waitMs: 300 }, sendMs: 200 };
    const lines: string[] = [];
    const postbox = postboxAt(service.port, bounds, lines);

    for (let round = 0; round < rounds; round++) {
      await expect(Promise.all([postbox.post("codes", envelope("registration_code")), postbox.post("codes", envelope("registration_code"))])).resolves.toEqual(["failed", "failed"]);
    }
    expect(service.stalled()).toBe(2 * rounds);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(service.openNow()).toBe(0);

    const started = performance.now();
    await expect(postbox.post("notices", envelope("invented_notice"))).resolves.toBe("sent");
    expect(performance.now() - started).toBeLessThan(bounds.sendMs);
    expect(service.taken()).toBe(1);
    expect(service.mostOpen()).toBeLessThanOrEqual(bounds.codes.atOnce);
    expect(service.connections()).toBe(2 * rounds + 1);
    const failed = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line["outcome"] === "failed");
    expect(failed.map((line) => line["error"])).toEqual(Array.from({ length: 2 * rounds }, () => "ETIMEDOUT"));
  });

  // A service that never closes its side keeps no socket of Turfer open
  // longer than a second after the mail package closed it (CodeRabbit on
  // turfer#117, second round; Beslissingen 2027-01-01: 1 s).
  it("lets go within a second of the sockets of codes cut off at their deadline, also before a service that never closes its side", async () => {
    const rounds = 4;
    const service = await mailService({ silent: 0, stall: 2 * rounds, closesItsSide: false });
    closing.push(() => service.close());
    const bounds: PostboxBounds = { codes: { atOnce: 2, waiting: 20, waitMs: 300 }, notices: { atOnce: 1, waiting: 20, waitMs: 300 }, sendMs: 200 };
    const postbox = postboxAt(service.port, bounds);

    for (let round = 0; round < rounds; round++) {
      await expect(Promise.all([postbox.post("codes", envelope("registration_code")), postbox.post("codes", envelope("registration_code"))])).resolves.toEqual(["failed", "failed"]);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_300));
    expect(service.openNow()).toBe(0);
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

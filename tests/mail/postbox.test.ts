// The postbox of the mail module: every mail leaves through its own queue,
// with a fixed number at once, a short queue and a deadline, so that a
// visitor without a session can never pile up connections, memory or time by
// asking for mail (accounts.md in turfer-ops, "Wat een buitenstaander
// uitlokt, is begrensd"). A notice about the security of an account keeps a
// place of its own, which codes that anyone can ask for never take.
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { createLogger } from "../../apps/server/src/logger.ts";
import { type Envelope, type MailTransport, type PostboxBounds, type TransportMessage, closeWaitMs, createPostbox, postboxBounds } from "../../apps/server/src/mail/postbox.ts";
import { expectCleanLog } from "../http/log-catcher.ts";

// Short times, so that the tests run in a moment; the real ones are checked
// on their own below.
const bounds: PostboxBounds = {
  codes: { atOnce: 2, waiting: 20, waitMs: 200 },
  notices: { atOnce: 1, waiting: 20, waitMs: 200 },
  sendMs: 300,
};

const address = "invented.person@example.com";
const code = "482915";

function envelope(kind = "registration_code"): Envelope {
  return {
    kind,
    locale: "nl",
    from: { name: "Turfer", address: "noreply@example.com" },
    to: address,
    subject: "Je code voor Turfer",
    text: `Je code: ${code}`,
    html: `<p>Je code: ${code}</p>`,
    attachments: [],
  };
}

// A transport whose sends wait until the test lets them end, or that answers
// at once, fails, or never ends. held() lists the sends that are on their way.
function fakeTransport(mode: "hold" | "ok" | "fail" | "deaf" = "hold") {
  const calls: TransportMessage[] = [];
  const held: { message: TransportMessage; release: () => void }[] = [];
  let closed = false;
  const transport: MailTransport = {
    sendMail(message) {
      calls.push(message);
      if (mode === "ok") return Promise.resolve({ messageId: `<${String(calls.length)}.invented@example.com>` });
      if (mode === "fail") return Promise.reject(Object.assign(new Error(`Recipient ${address} refused`), { code: "EENVELOPE" }));
      return new Promise((resolve, reject) => {
        const entry = { message, release: () => resolve({ messageId: `<${String(calls.length)}.invented@example.com>` }) };
        held.push(entry);
        // A transport that hears its deadline stops; a deaf one never does.
        if (mode === "hold") {
          message.signal.addEventListener("abort", () => {
            held.splice(held.indexOf(entry), 1);
            reject(Object.assign(new Error("aborted"), { code: "ABORT_ERR" }));
          });
        }
      });
    },
    close() {
      closed = true;
    },
  };
  return { transport, calls, held, closed: () => closed };
}

function postboxWith(transport: MailTransport, options: { lines?: string[]; now?: () => number; bounds?: PostboxBounds; closeMs?: number } = {}) {
  const lines = options.lines ?? [];
  const log = createLogger({ write: (line) => void lines.push(line) });
  return createPostbox({
    transport,
    log,
    bounds: options.bounds ?? bounds,
    ...(options.now ? { now: options.now } : {}),
    ...(options.closeMs === undefined ? {} : { closeMs: options.closeMs }),
  });
}

describe("the postbox of the mail module", () => {
  it("sends at most two codes at once, lets twenty wait, and drops the next one at once without sending it", async () => {
    const fake = fakeTransport();
    const postbox = postboxWith(fake.transport);
    const outcomes = Array.from({ length: 22 }, () => postbox.post("codes", envelope()));
    await sleep(5);
    expect(fake.calls).toHaveLength(2);
    expect(postbox.load().codes).toEqual({ running: 2, waiting: 20 });

    const started = performance.now();
    await expect(postbox.post("codes", envelope())).resolves.toBe("dropped");
    expect(performance.now() - started).toBeLessThan(50);
    expect(fake.calls).toHaveLength(2);

    for (const entry of [...fake.held]) entry.release();
    await sleep(5);
    expect(fake.calls).toHaveLength(4);
    // Cleared without waiting for each in turn.
    for (const entry of [...fake.held]) entry.release();
    await Promise.all(outcomes.slice(0, 4));
  });

  it("drops a code that waits longer than its wait, without sending it", async () => {
    const fake = fakeTransport();
    const postbox = postboxWith(fake.transport);
    void postbox.post("codes", envelope());
    void postbox.post("codes", envelope());
    const started = performance.now();
    await expect(postbox.post("codes", envelope())).resolves.toBe("dropped");
    expect(performance.now() - started).toBeGreaterThanOrEqual(bounds.codes.waitMs - 5);
    expect(fake.calls).toHaveLength(2);
  });

  it("keeps a place for a notice, also while codes fill their places and their queue", async () => {
    const fake = fakeTransport();
    const postbox = postboxWith(fake.transport);
    for (let i = 0; i < 22; i++) void postbox.post("codes", envelope());
    await sleep(5);
    await expect(postbox.post("codes", envelope())).resolves.toBe("dropped");

    const notice = postbox.post("notices", envelope("invented_notice"));
    await sleep(5);
    expect(fake.calls).toHaveLength(3);
    expect(fake.calls[2]?.subject).toBe("Je code voor Turfer");
    fake.held.find((entry) => entry.message === fake.calls[2])?.release();
    await expect(notice).resolves.toBe("sent");
  });

  it("gives up a send at its deadline, frees its place for the next one, and tries no second time", async () => {
    const fake = fakeTransport("hold");
    // Waiting longer than one send takes, so that the third one gets a place.
    const postbox = postboxWith(fake.transport, { bounds: { ...bounds, codes: { ...bounds.codes, waitMs: 1_000 } } });
    const started = performance.now();
    const first = postbox.post("codes", envelope());
    void postbox.post("codes", envelope());
    const third = postbox.post("codes", envelope());

    await expect(first).resolves.toBe("failed");
    const took = performance.now() - started;
    expect(took).toBeGreaterThanOrEqual(bounds.sendMs - 5);
    expect(took).toBeLessThan(bounds.sendMs + 100);
    await sleep(5);
    // The place of the first one went to the third, which waited less than
    // its wait.
    expect(fake.calls).toHaveLength(3);
    await expect(third).resolves.toBe("failed");
    expect(fake.calls).toHaveLength(3);
  });

  it("frees the place at the deadline also when the transport does not stop", async () => {
    const fake = fakeTransport("deaf");
    const postbox = postboxWith(fake.transport);
    const first = postbox.post("codes", envelope());
    await expect(first).resolves.toBe("failed");
    expect(postbox.load().codes).toEqual({ running: 0, waiting: 0 });
  });

  it("tries a mail once: a send that fails is failed, and not sent again", async () => {
    const fake = fakeTransport("fail");
    const postbox = postboxWith(fake.transport);
    await expect(postbox.post("codes", envelope())).resolves.toBe("failed");
    await sleep(20);
    expect(fake.calls).toHaveLength(1);
  });

  it("hands the transport the mail and a signal for its deadline, and nothing of its own", async () => {
    const fake = fakeTransport("ok");
    const postbox = postboxWith(fake.transport);
    await expect(postbox.post("codes", envelope())).resolves.toBe("sent");
    const [sent] = fake.calls;
    expect(Object.keys(sent ?? {}).sort()).toEqual(["attachments", "from", "html", "signal", "subject", "text", "to"]);
    expect(sent?.signal).toBeInstanceOf(AbortSignal);
  });

  // The message id without its domain: the logger takes anything with an @
  // for an address.
  it("writes one line per mail, with its kind, language, outcome and message id, never its address, code or text", async () => {
    const lines: string[] = [];
    await postboxWith(fakeTransport("ok").transport, { lines }).post("codes", envelope());
    await postboxWith(fakeTransport("fail").transport, { lines }).post("codes", envelope());

    expect(lines).toHaveLength(2);
    const [sent, failed] = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(sent).toMatchObject({ event: "mail", kind: "registration_code", locale: "nl", outcome: "sent", message_id: "1.invented" });
    // The code of the error only: its message may hold the address.
    expect(failed).toMatchObject({ event: "mail", kind: "registration_code", locale: "nl", outcome: "failed", error: "EENVELOPE" });
    // Only these fields: masking in logger.ts is a safety net, not a
    // permission, so an address that it would mask may not be there either.
    const own = ["event", "kind", "level", "locale", "module", "msg", "outcome", "time"];
    expect(Object.keys(sent ?? {}).sort()).toEqual([...own, "message_id"].sort());
    expect(Object.keys(failed ?? {}).sort()).toEqual([...own, "error"].sort());
    expectCleanLog(lines, { addresses: [address], codes: [code, "Je code"] });
  });

  it("writes one line a minute at most for mails that lapse in a full queue", async () => {
    const lines: string[] = [];
    let now = 0;
    const postbox = postboxWith(fakeTransport().transport, { lines, now: () => now });
    for (let i = 0; i < 22; i++) void postbox.post("codes", envelope());
    for (let i = 0; i < 100; i++) await postbox.post("codes", envelope());
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ event: "mail", outcome: "dropped", lane: "codes" });

    now += 60_001;
    await postbox.post("codes", envelope());
    expect(lines).toHaveLength(2);
    expectCleanLog(lines, { addresses: [address], codes: [code] });
  });

  it("closes its transport", async () => {
    const fake = fakeTransport("ok");
    await postboxWith(fake.transport).close();
    expect(fake.closed()).toBe(true);
  });

  // When the server stops, as at a rollout: no mail vanishes without a line,
  // and none goes to a transport that closed (the second external review of
  // turfer#117; Beslissingen 2027-01-01).
  it("when it closes, lets a waiting mail and every new one lapse with a line each, and waits for the mails on their way before it closes its transport", async () => {
    const fake = fakeTransport("hold");
    const lines: string[] = [];
    const postbox = postboxWith(fake.transport, { lines, closeMs: 1_000 });
    const running = [postbox.post("codes", envelope()), postbox.post("codes", envelope())];
    const waiting = postbox.post("codes", envelope());
    await sleep(5);

    const closing = postbox.close();
    await sleep(5);
    expect(await Promise.race([waiting, sleep(50).then(() => "pending")])).toBe("dropped");
    expect(await postbox.post("notices", envelope("invented_notice"))).toBe("dropped");
    expect(fake.calls).toHaveLength(2);
    expect(fake.closed()).toBe(false);

    for (const entry of [...fake.held]) entry.release();
    expect(await Promise.all(running)).toEqual(["sent", "sent"]);
    await closing;
    expect(fake.closed()).toBe(true);
    const said = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(said.filter((line) => line["outcome"] === "dropped").map((line) => [line["lane"], line["error"]])).toEqual([
      ["codes", "ECLOSED"],
      ["notices", "ECLOSED"],
    ]);
    expect(said.filter((line) => line["outcome"] === "sent")).toHaveLength(2);
    expectCleanLog(lines, { addresses: [address], codes: [code] });
  });

  // At its bound it cuts off what still runs, itself: the mail package lets
  // a connection that is delivering finish first when it closes (the
  // re-review of the first external review of turfer#117). The service may
  // have taken such a mail all the same, so its line says failed, ECLOSED.
  it("closes after its bound while a mail is still on its way, cuts it off, and says so in a line", async () => {
    const fake = fakeTransport("deaf");
    const lines: string[] = [];
    const postbox = postboxWith(fake.transport, { lines, closeMs: 100, bounds: { ...bounds, sendMs: 5_000 } });
    const running = postbox.post("codes", envelope());
    await sleep(5);

    const started = performance.now();
    await postbox.close();
    const took = performance.now() - started;

    expect(took).toBeGreaterThanOrEqual(90);
    expect(took).toBeLessThan(400);
    expect(fake.calls[0]?.signal.aborted).toBe(true);
    expect(await Promise.race([running, sleep(0).then(() => "pending")])).toBe("failed");
    expect(fake.closed()).toBe(true);
    const said = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(said.filter((line) => line["outcome"] === "cut_off")).toMatchObject([{ event: "mail", running: 1 }]);
    expect(said.filter((line) => line["outcome"] === "failed").map((line) => line["error"])).toEqual(["ECLOSED"]);
  });

  it("lets a transport that hears its signal stop at the bound of closing, long before the deadline of the send", async () => {
    const fake = fakeTransport("hold");
    const lines: string[] = [];
    const postbox = postboxWith(fake.transport, { lines, closeMs: 100, bounds: { ...bounds, sendMs: 5_000 } });
    const running = [postbox.post("codes", envelope()), postbox.post("codes", envelope())];
    await sleep(5);
    expect(fake.held).toHaveLength(2);

    await postbox.close();

    expect(fake.held).toHaveLength(0);
    expect(await Promise.all(running)).toEqual(["failed", "failed"]);
    const said = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(said.filter((line) => line["outcome"] === "failed").map((line) => line["error"])).toEqual(["ECLOSED", "ECLOSED"]);
  });

  it("closes at once when no mail is on its way", async () => {
    const fake = fakeTransport("ok");
    const started = performance.now();
    await postboxWith(fake.transport, { closeMs: 1_000 }).close();
    expect(performance.now() - started).toBeLessThan(100);
    expect(fake.closed()).toBe(true);
  });

  // Inside the 10 s that Docker gives from SIGTERM to SIGKILL, with room
  // for the requests that end first.
  it("waits at most 5 s for the mails on their way when it closes", () => {
    expect(closeWaitMs).toBe(5_000);
  });

  it("has the numbers that were chosen: 2 codes and 1 notice at once, 20 waiting, 10 s to wait and 20 s to send", () => {
    expect(postboxBounds).toEqual({
      codes: { atOnce: 2, waiting: 20, waitMs: 10_000 },
      notices: { atOnce: 1, waiting: 20, waitMs: 10_000 },
      sendMs: 20_000,
    });
  });
});

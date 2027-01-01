// Where every mail leaves: its own queue before the mail service, with a
// fixed number at once, a short queue with a wait, and a deadline for each
// send (accounts.md in turfer-ops, "Wat een buitenstaander uitlokt, is
// begrensd"). The pool of the mail package keeps a queue without an end, so
// the bound is Turfer's own, in front of it.
//
// Two lanes. Codes, which anyone can ask for, take at most two connections;
// a notice about the security of an account (from step 4.4) has a place of
// its own that no code ever takes, so that a wave of requests without a
// session never keeps one from leaving. A mail that finds no place, or waits
// longer than its lane allows, lapses: nothing is sent, one line says so,
// and whoever asked for it gets the same answer as ever, since mail goes in
// the background.
//
// A mail is tried once. A send that fails or passes its deadline is not sent
// again: the service may have taken it all the same, and a second try would
// send the same code twice. Asking again (step 4.2) covers a lost mail.
import type { Locale } from "@turfer/core";
import type { Logger } from "pino";
import { type Bounds, Busy, bounded } from "../http/bounded.ts";

export type Lane = "codes" | "notices";

// A mail as it leaves: written out in its language, ready for the service.
export interface Envelope {
  // What kind of mail it is, and its language: all that its line in the log
  // says about it.
  kind: string;
  locale: Locale;
  from: { name: string; address: string };
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments: InlineImage[];
}

// A picture that travels inside the mail and that its HTML shows by its
// content id: nothing is ever loaded from a server.
export interface InlineImage {
  filename: string;
  content: Buffer;
  contentType: string;
  cid: string;
}

export type TransportMessage = Omit<Envelope, "kind" | "locale"> & { signal: AbortSignal };

// The part of the mail package that Turfer uses: one send, and closing its
// connections. A test puts a transport of its own here.
export interface MailTransport {
  sendMail(message: TransportMessage): Promise<{ messageId?: string }>;
  close(): void;
}

export interface PostboxBounds {
  codes: Bounds;
  notices: Bounds;
  // How long one send may take, from the moment it has its place.
  sendMs: number;
}

// Beslissingen 2027-01-01: 2 codes and 1 notice at once, 20 of
// each waiting, at most 10 s to wait and 20 s to send, so that every mail has
// an outcome within 30 s and a service that keeps silent never holds more
// than 3 connections. A code is valid for 10 minutes, so its wait goes
// unnoticed.
export const postboxBounds: PostboxBounds = {
  codes: { atOnce: 2, waiting: 20, waitMs: 10_000 },
  notices: { atOnce: 1, waiting: 20, waitMs: 10_000 },
  sendMs: 20_000,
};

// When the server stops, as at a rollout, the mails on their way get this
// long to end before the transport closes: inside the 10 s that Docker gives
// from SIGTERM to SIGKILL, with room for the requests that end first
// (Beslissingen 2027-01-01, the second external review of turfer#117).
export const closeWaitMs = 5_000;

// What became of one mail. It is never an error: whoever posts it does not
// wait for it, and learns nothing of it that the address could give away.
export type PostOutcome = "sent" | "dropped" | "failed";

export interface Postbox {
  post(lane: Lane, envelope: Envelope): Promise<PostOutcome>;
  load(): Record<Lane, { running: number; waiting: number }>;
  close(): Promise<void>;
}

export interface PostboxSetup {
  transport: MailTransport;
  log: Logger;
  bounds?: PostboxBounds;
  // The clock of the line about a full queue.
  now?: () => number;
  // How long close() waits for the mails on their way; shorter in tests.
  closeMs?: number;
}

// Only the code of an error, such as ETIMEDOUT or EENVELOPE: its message can
// hold what the service answered, and with it the address.
const errorCode = (error: unknown): string => {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{0,39}$/.test(code) ? code : "unknown";
};

// The Message-ID without its domain, which is always that of MAIL_FROM: the
// logger takes anything with an @ for an address and masks it.
const messageIdOf = (messageId: string | undefined): string | null => {
  const part = /^<?([^@<>\s]{1,200})@/.exec(messageId ?? "")?.[1];
  return part ?? null;
};

class Deadline extends Error {
  readonly code = "ETIMEDOUT";
  constructor() {
    super("The send took longer than its deadline");
    this.name = "Deadline";
  }
}

class Closed extends Error {
  readonly code = "ECLOSED";
  constructor() {
    super("The mail module closed");
    this.name = "Closed";
  }
}

export function createPostbox({ transport, log, bounds = postboxBounds, now = () => performance.now(), closeMs = closeWaitMs }: PostboxSetup): Postbox {
  const mail = log.child({ module: "mail" });
  const lanes: Record<Lane, ReturnType<typeof bounded>> = { codes: bounded(bounds.codes), notices: bounded(bounds.notices) };
  // A full queue writes one line a minute at most, for each lane.
  const fullSince: Record<Lane, number> = { codes: -Infinity, notices: -Infinity };
  const lapsed = (lane: Lane, envelope: Envelope) => {
    if (now() - fullSince[lane] <= 60_000) return;
    fullSince[lane] = now();
    mail.warn({ event: "mail", lane, kind: envelope.kind, outcome: "dropped" }, "The mail queue was full: a mail lapsed, and no more lines about it for a minute");
  };
  // Once it closes, a mail that waits and every new one lapse, each with a
  // line of its own: none vanishes without one, and none goes to a transport
  // that closed.
  const closing = new AbortController();
  const closed = (lane: Lane, envelope: Envelope) => {
    mail.warn({ event: "mail", lane, kind: envelope.kind, outcome: "dropped", error: "ECLOSED" }, "The mail module closed: a mail lapsed");
    return "dropped" as const;
  };
  // The mails on their way, until their line is written, and what cuts each
  // send off when the postbox closes.
  const onTheirWay = new Set<Promise<void>>();
  const cutting = new Set<() => void>();

  // The send, with its deadline. The transport hears it through the signal;
  // one that does not stop all the same gives its place up at the deadline.
  // The deadline settles first, so that its line says ETIMEDOUT: the mail
  // package answers the signal at once with an abort of its own (EABORT),
  // which would otherwise win.
  // The same holds when the postbox closes and cuts a send off (ECLOSED).
  const send = async (message: Omit<TransportMessage, "signal">) => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cut: () => void = () => undefined;
    const deadline = new Promise<never>((_, reject) => {
      const end = (error: Error) => {
        reject(error);
        stop.abort(error);
      };
      timer = setTimeout(() => end(new Deadline()), bounds.sendMs);
      cut = () => end(new Closed());
    });
    cutting.add(cut);
    try {
      return await Promise.race([transport.sendMail({ ...message, signal: stop.signal }), deadline]);
    } finally {
      clearTimeout(timer);
      cutting.delete(cut);
    }
  };

  return {
    load: () => ({ codes: lanes.codes.load(), notices: lanes.notices.load() }),
    async post(lane, envelope) {
      let leave: () => void;
      try {
        leave = await lanes[lane].enter(closing.signal);
      } catch (error) {
        if (error instanceof Closed) return closed(lane, envelope);
        if (!(error instanceof Busy)) throw error;
        lapsed(lane, envelope);
        return "dropped";
      }
      // A place handed on just as the postbox began to close.
      if (closing.signal.aborted) {
        leave();
        return closed(lane, envelope);
      }
      const about = { event: "mail", kind: envelope.kind, locale: envelope.locale };
      const onItsWay = Promise.withResolvers<void>();
      onTheirWay.add(onItsWay.promise);
      try {
        const { from, to, subject, text, html, attachments } = envelope;
        const sent = await send({ from, to, subject, text, html, attachments });
        mail.info({ ...about, outcome: "sent", message_id: messageIdOf(sent.messageId) }, "A mail");
        return "sent";
      } catch (error) {
        mail.warn({ ...about, outcome: "failed", error: errorCode(error) }, "A mail");
        return "failed";
      } finally {
        onTheirWay.delete(onItsWay.promise);
        onItsWay.resolve();
        leave();
      }
    },
    // No new mail, the ones that wait lapse, and the ones on their way get
    // closeMs to end. What still runs then is said in one line and cut off
    // by the postbox itself: the mail package lets a connection that is
    // delivering finish first when it closes (the re-review of the first
    // external review of turfer#117). The service may have taken a mail
    // that was cut off all the same; its line says failed, ECLOSED. Only
    // then does the transport close.
    async close() {
      closing.abort(new Closed());
      let timer: ReturnType<typeof setTimeout> | undefined;
      const bound = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, closeMs);
      });
      try {
        await Promise.race([Promise.allSettled([...onTheirWay]), bound]);
      } finally {
        clearTimeout(timer);
      }
      if (onTheirWay.size > 0) {
        mail.warn({ event: "mail", outcome: "cut_off", running: onTheirWay.size }, "The mail module closed with mails on their way, and cut them off");
        for (const each of [...cutting]) each();
        await Promise.allSettled([...onTheirWay]);
      }
      await Promise.resolve(transport.close());
    },
  };
}

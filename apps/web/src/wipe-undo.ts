// Wiping the rows of a list and bringing them back, the same for every list
// (api/client.md, parts 2 and 11): the rides now, and the routes, lines and
// stops once their list moves onto it. Each list says how a row of its own
// is wiped and brought back, and in which words; this says what became of
// it, with the table of outcome.ts and the messages of write-message.ts.
//
// - A row wiped while the message of the last wipe is still on show counts
//   along: "3 ritten gewist · Ongedaan maken" brings all three back, the last
//   one first, so that what a later row needs comes back before it.
// - The message of a wipe is plain: a fact that can still be undone, no good
//   news (Beslissingen, 2026-12-27).
// - A wipe or an undo without an answer is "not sure", never "not wiped" or
//   "not brought back" (rule 7), and its message offers the same once more:
//   the same write gets the same answer. Where it can never go through (a
//   conflict, a refusal for good), no other try is offered (rule 9); a
//   conflict loads the list again and says so (part 2).
// - A refusal that may pass, such as a full day, is explained in a window
//   first, and then the undo is offered again (3.9b, choice 7).
// - When only part of an undo goes through, the message says how many came
//   back, and offers again only those that may still come back.
// - Nothing is said on a screen that is no longer on show (rule 5), and a
//   session that is gone shows sign-in (rule 6).
import { type FailureCode, failureOf } from "./api.ts";
import type { App, Still } from "./app.ts";
import { setBusy } from "./components/button.ts";
import { toastShown } from "./components/toast.ts";
import { writeMessages } from "./components/write-message.ts";
import { type Outcome, mayGoThrough, outcomeOf } from "./outcome.ts";

// Why a row did not come back, as a list says it. waits: its line or a stop
// did not come back yet in this very undo, and it may once that one does.
export type NotBack = "unsure" | "notNow" | "conflict" | "gone" | "waits" | "refused";

// What a list has to add once a row is back, such as the segments of a stop
// that could not all come back: its words, the kind of message, and the
// same writes once more where they may still go through.
export interface Remark {
  text: string;
  outcome: Exclude<Outcome, "kept">;
  again?: () => Promise<Remark | void>;
}

// A row a list did not bring back for a reason of its own, said in its own
// words, such as a line whose number another line took since. Nothing was
// written; mayGoThrough says whether the same undo may still go through.
export class NotBrought extends Error {
  readonly text: string;
  readonly mayGoThrough: boolean;

  constructor(text: string, mayGoThrough: boolean) {
    super(text);
    this.name = "NotBrought";
    this.text = text;
    this.mayGoThrough = mayGoThrough;
  }
}

// A row the list wiped, with the way to bring it back as the list had it, on
// the version of its own wipe (part 2). A row that another row of the same
// list may need back first, as a line or a stop under a route, gives its id;
// a row that needs such rows names their ids.
export interface Wiped<K extends string> {
  kind: K;
  id?: string;
  needs?: readonly string[];
  bringBack: () => Promise<Remark | void>;
}

// What a list says itself while it wipes, in the messages of that row, such
// as a row that changed elsewhere since the list loaded. With again, the
// message offers the same wipe once more.
export type Tell = (outcome: Outcome, text: string, again?: boolean) => void;

// How many rows of each kind.
export type Counts<K extends string> = Map<K, number>;

export interface WipeWords<K extends string> {
  // The undo in the message of a wipe: "Ongedaan maken".
  undo: string;
  // "Rit gewist", "3 ritten gewist"; and "Rit teruggezet".
  wiped: (counts: Counts<K>) => string;
  restored: (counts: Counts<K>) => string;
  // A wipe of one row that did not go: no answer, another device was first
  // (by its code, and whether the list could load again), or another
  // refusal.
  wipeUnsure: (kind: K) => string;
  wipeConflict: (kind: K, loaded: boolean, code: FailureCode) => string;
  wipeFailed: (kind: K) => string;
  // An undo of one row that did not come back. And of more rows of which
  // some or none did: how many came back, and of the others how many for
  // each reason, so that a row refused for good is never said to be only
  // not sure, or the other way round (Codex on #94); whether the same undo
  // is offered again for some, and whether the list loaded again (null when
  // it did not need to).
  notBack: (kind: K, why: NotBack, loaded: boolean, code: FailureCode) => string;
  notAllBack: (back: Counts<K>, notBack: Map<NotBack, Counts<K>>, again: boolean, loaded: boolean | null) => string;
}

export interface WipeUndoOptions<K extends string> {
  app: App;
  still: Still;
  words: WipeWords<K>;
  // Draws the list as the book has it now.
  redraw: () => void;
  // Loads the list again, and draws it: whether it could, or null for
  // someone who went elsewhere meanwhile or whose session is gone.
  reload: () => Promise<boolean | null>;
  // Explains a refusal that may pass in a window, such as a full day.
  explain?: (code: FailureCode) => Promise<void>;
}

const countsOf = <K extends string>(rows: readonly { kind: K }[]): Counts<K> => {
  const counts = new Map<K, number>();
  for (const row of rows) counts.set(row.kind, (counts.get(row.kind) ?? 0) + 1);
  return counts;
};

const notBackOf = (code: FailureCode, outcome: Outcome): NotBack => {
  if (outcome === "unsure") return "unsure";
  if (outcome === "refusedForNow") return "notNow";
  if (outcome === "conflict") return "conflict";
  // A ride or a route comes back only on a live line and live stops.
  if (code === "reference_not_found") return "gone";
  return "refused";
};

// A row that did not come back, and why.
interface Failure<K extends string> {
  row: Wiped<K>;
  outcome: Exclude<Outcome, "kept">;
  why: NotBack;
  // The code of the API, or the words of the list (NotBrought).
  code: FailureCode | null;
  text: string | null;
}

export function wipeUndo<K extends string>({ app, still, words, redraw, reload, explain }: WipeUndoOptions<K>) {
  const { t } = app;
  const close = t("message.close");
  // The rows the message on show offers to bring back, and that message.
  let group: { rows: Wiped<K>[]; message: HTMLElement | null } | null = null;
  const said = writeMessages();
  // What was said of the wipe of each row, by its key: a later wipe of the
  // same row, from its message or from its own button, takes its place, and
  // once one went through, "not sure" never comes back.
  const ofRow = new Map<string, ReturnType<typeof writeMessages>>();
  const aboutRow = (key: string) => ofRow.get(key) ?? ofRow.set(key, writeMessages()).get(key)!;
  // The rows whose wipe is on its way, by their key.
  const busy = new Set<string>();

  // Brings rows back, the last one first, and says what became of them. The
  // writes go on for someone who went elsewhere meanwhile: an undo that was
  // clicked is done, and only what the list would say is left out (part 2).
  async function bringBack(rows: Wiped<K>[], about = writeMessages()): Promise<void> {
    const back: Wiped<K>[] = [];
    const failed: Failure<K>[] = [];
    const remarks = new Map<Wiped<K>, Remark>();
    // Whether a server of a newer build answered a write: it went through,
    // and this page cannot read the answer (build.ts).
    let updated = false;
    // The last one first: what a later row needs comes back before it.
    for (const row of [...rows].reverse()) {
      try {
        const remark = await row.bringBack();
        back.push(row);
        if (remark) remarks.set(row, remark);
      } catch (error) {
        if (error instanceof NotBrought) {
          failed.push({ row, outcome: error.mayGoThrough ? "refusedForNow" : "refused", why: error.mayGoThrough ? "notNow" : "refused", code: null, text: error.text });
          continue;
        }
        const code = failureOf(error);
        const outcome = outcomeOf(code);
        if (outcome === "signedOut") {
          if (still()) app.session.expired();
          return;
        }
        // It went through; the others of the undo still say what became of
        // them, and may still be offered again (Codex on #97).
        if (outcome === "updated") {
          updated = true;
          back.push(row);
          continue;
        }
        // A row wiped before its line or a stop that did not come back in
        // this very try, but may: it waits for that one, and is offered again
        // with it, never refused for good (Codex on #97). Only a row it
        // needs counts: another row cannot bring back a line wiped elsewhere
        // (Codex on #94). The last one comes back first, so what it waits
        // for was tried before it.
        const needed = (each: Failure<K>) => each.row.id !== undefined && (row.needs?.includes(each.row.id) ?? false);
        const waits = notBackOf(code, outcome) === "gone" && failed.some((each) => needed(each) && mayGoThrough(each.outcome));
        failed.push({ row, outcome: waits ? "refusedForNow" : outcome, why: waits ? "waits" : notBackOf(code, outcome), code, text: null });
      }
    }
    if (!still()) return;
    if (failed.length === 0 && remarks.size === 0) {
      redraw();
      if (!updated) about.say({ outcome: "kept", text: words.restored(countsOf(back)), close, still });
      else about.say({ outcome: "updated", text: rows.length === 1 ? t("app.outdated") : `${words.restored(countsOf(back))} ${t("app.outdated")}`, close, still });
      return;
    }
    // The kind of message: that of a failure or a remark that may still go
    // through, if any, so that those can be offered again; otherwise that of
    // the first.
    const leads = [...failed.map((each) => each.outcome), ...[...remarks.values()].map((remark) => remark.outcome)];
    const outcome = leads.find((each) => mayGoThrough(each)) ?? leads[0]!;
    // A refusal that may pass, such as a full day, is explained first.
    const notNow = failed.find((each) => each.why === "notNow" && each.code !== null);
    if (notNow?.code && explain) {
      await explain(notNow.code);
      if (!still()) return;
    }
    // Another device was first: the same undo stays refused, so the list
    // loads again and shows the rows as they are.
    let loaded: boolean | null = null;
    if (failed.some((each) => each.why === "conflict" || each.why === "gone")) {
      loaded = await reload();
      if (loaded === null) return;
    } else redraw();
    // Offered again in the order they were wiped, so that the next try, too,
    // brings the last one back first (Codex on #94): a row that did not come
    // back and may, or what a remark offers once more.
    const failureOf_ = new Map(failed.map((each) => [each.row, each]));
    const again = rows.flatMap((row): Wiped<K>[] => {
      const failure = failureOf_.get(row);
      if (failure) return mayGoThrough(failure.outcome) ? [row] : [];
      const remark = remarks.get(row);
      return remark?.again ? [{ kind: row.kind, bringBack: remark.again }] : [];
    });
    const single = rows.length === 1 ? failed[0] : undefined;
    const reasons = new Map<NotBack, Wiped<K>[]>();
    for (const each of failed) reasons.set(each.why, [...(reasons.get(each.why) ?? []), each.row]);
    const notes = [...[...remarks.values()].map((remark) => remark.text), ...(updated ? [t("app.outdated")] : [])];
    const text =
      failed.length === 0
        ? rows.length === 1
          ? notes.join(" ")
          : [words.restored(countsOf(back)), ...notes].join(" ")
        : [
            single
              ? (single.text ?? words.notBack(single.row.kind, single.why, loaded ?? true, single.code ?? "internal_error"))
              : words.notAllBack(countsOf(back), new Map([...reasons].map(([why, which]) => [why, countsOf(which)])), again.length > 0, loaded),
            ...notes,
          ].join(" ");
    about.say({ outcome, text, close, still, again: { label: t("message.again"), onClick: () => void bringBack(again, about) } });
  }

  // Wipes one row, known by its key: send wipes it, and gives the row as it
  // can come back, or null when the list said itself what happened (tell)
  // and nothing is to undo.
  async function wipe(kind: K, key: string, send: (tell: Tell) => Promise<Wiped<K> | null>, control: HTMLButtonElement): Promise<void> {
    // One wipe of a row at a time. A try from its message while one from its
    // own button is on its way would answer out of order, and an older
    // failure could take the place of a newer success (Codex on #94).
    if (busy.has(key)) return;
    busy.add(key);
    try {
      await wipeOnce(kind, key, send, control);
    } finally {
      busy.delete(key);
    }
  }

  async function wipeOnce(kind: K, key: string, send: (tell: Tell) => Promise<Wiped<K> | null>, control: HTMLButtonElement): Promise<void> {
    const about = aboutRow(key);
    const tryAgain = { label: t("message.again"), onClick: () => void wipe(kind, key, send, control) };
    const tell: Tell = (outcome, text, again = false) => void about.say({ outcome, text, close, still, ...(again ? { again: tryAgain } : {}) });
    setBusy(control, true);
    let wiped: Wiped<K> | null;
    try {
      wiped = await send(tell);
    } catch (error) {
      setBusy(control, false);
      if (!still()) return;
      const code = failureOf(error);
      const outcome = outcomeOf(code);
      if (outcome === "signedOut") return app.session.expired();
      if (outcome === "conflict") {
        // Another device changed the row, or wiped it, since the list loaded:
        // a wipe on the version this list saw stays refused. The list loads
        // again, and the message waits for that, since it says what happened.
        const loaded = await reload();
        if (loaded !== null) about.say({ outcome, text: words.wipeConflict(kind, loaded, code), close, still });
        return;
      }
      // The server runs a newer build and answered: the row is wiped, and
      // this page cannot read it (build.ts). Never "not wiped".
      if (outcome === "updated") return void about.say({ outcome, text: t("app.outdated"), close, still });
      about.say({ outcome, text: outcome === "unsure" ? words.wipeUnsure(kind) : words.wipeFailed(kind), close, still, again: tryAgain });
      return;
    }
    // A wipe the list said itself what became of has nothing to undo; its
    // row, if still there, gets its Wis back (Codex on #97).
    if (wiped === null) setBusy(control, false);
    // Its message and its undo belong to this list.
    if (!still() || wiped === null) return;
    about.done();
    redraw();
    // Counted along while the message of the last wipe is still on show.
    const rows = group && toastShown(group.message) ? [...group.rows, wiped] : [wiped];
    const mine = { rows, message: null as HTMLElement | null };
    group = mine;
    mine.message = said.say({
      outcome: "kept",
      plain: true,
      text: words.wiped(countsOf(rows)),
      close,
      still,
      action: {
        label: words.undo,
        onClick: () => {
          if (group === mine) group = null;
          void bringBack(rows);
        },
      },
    });
  }

  return { wipe };
}

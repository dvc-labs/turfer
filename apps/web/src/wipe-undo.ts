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

// Why a row did not come back, as a list says it.
export type NotBack = "unsure" | "notNow" | "conflict" | "gone" | "refused";

// A row the list wiped, with the way to bring it back as the list had it, on
// the version of its own wipe (part 2).
export interface Wiped<K extends string> {
  kind: K;
  bringBack: () => Promise<unknown>;
}

// How many rows of each kind.
export type Counts<K extends string> = Map<K, number>;

export interface WipeWords<K extends string> {
  // The undo in the message of a wipe: "Ongedaan maken".
  undo: string;
  // "Rit gewist", "3 ritten gewist"; and "Rit teruggezet".
  wiped: (counts: Counts<K>) => string;
  restored: (counts: Counts<K>) => string;
  // A wipe of one row that did not go: no answer, another device was first
  // (and whether the list could load again), or another refusal.
  wipeUnsure: (kind: K) => string;
  wipeConflict: (kind: K, loaded: boolean) => string;
  wipeFailed: (kind: K) => string;
  // An undo of one row that did not come back. And of more rows of which
  // some or none did: how many came back, and of the others how many for
  // each reason, so that a row refused for good is never said to be only
  // not sure, or the other way round (Codex on #94); whether the same undo
  // is offered again for some, and whether the list loaded again (null when
  // it did not need to).
  notBack: (kind: K, why: NotBack, loaded: boolean) => string;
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

const countsOf = <K extends string>(rows: readonly Wiped<K>[]): Counts<K> => {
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

  async function bringBack(rows: Wiped<K>[], about = writeMessages()): Promise<void> {
    const back: Wiped<K>[] = [];
    const failed: { row: Wiped<K>; code: FailureCode }[] = [];
    // The last one first: what a later row needs comes back before it.
    for (const row of [...rows].reverse()) {
      try {
        await row.bringBack();
        back.push(row);
      } catch (error) {
        const code = failureOf(error);
        if (outcomeOf(code) === "signedOut") {
          if (still()) app.session.expired();
          return;
        }
        failed.push({ row, code });
      }
    }
    if (!still()) return;
    if (failed.length === 0) {
      redraw();
      about.say({ outcome: "kept", text: words.restored(countsOf(back)), close, still });
      return;
    }
    // The kind of message: that of a failure that may still go through, if
    // any, so that those can be offered again; otherwise that of the first.
    const lead = failed.find((each) => mayGoThrough(outcomeOf(each.code))) ?? failed[0]!;
    const outcome = outcomeOf(lead.code);
    if (outcome === "updated") {
      redraw();
      about.say({ outcome, text: t("app.outdated"), close, still });
      return;
    }
    // The rows that did not come back, by why.
    const reasons = new Map<NotBack, Wiped<K>[]>();
    for (const each of failed) {
      const why = notBackOf(each.code, outcomeOf(each.code));
      reasons.set(why, [...(reasons.get(why) ?? []), each.row]);
    }
    // A refusal that may pass, such as a full day, is explained first.
    const notNow = failed.find((each) => notBackOf(each.code, outcomeOf(each.code)) === "notNow");
    if (notNow && explain) {
      await explain(notNow.code);
      if (!still()) return;
    }
    // Another device was first: the same undo stays refused, so the list
    // loads again and shows the rows as they are.
    let loaded: boolean | null = null;
    if (reasons.has("conflict") || reasons.has("gone")) {
      loaded = await reload();
      if (loaded === null) return;
    } else redraw();
    // Offered again in the order they were wiped, so that the next try, too,
    // brings the last one back first (Codex on #94).
    const codeOf = new Map(failed.map((each) => [each.row, each.code]));
    const again = rows.filter((row) => {
      const code = codeOf.get(row);
      return code !== undefined && mayGoThrough(outcomeOf(code));
    });
    const kind = rows[0]?.kind;
    about.say({
      outcome,
      text:
        rows.length === 1 && kind !== undefined
          ? words.notBack(kind, notBackOf(lead.code, outcome), loaded ?? true)
          : words.notAllBack(countsOf(back), new Map([...reasons].map(([why, which]) => [why, countsOf(which)])), again.length > 0, loaded),
      close,
      still,
      again: { label: t("message.again"), onClick: () => void bringBack(again, about) },
    });
  }

  // Wipes one row, known by its key: send wipes it, and gives the row as it
  // can come back, or null when the list said itself what happened and
  // nothing is to undo.
  async function wipe(kind: K, key: string, send: () => Promise<Wiped<K> | null>, control: HTMLButtonElement): Promise<void> {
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

  async function wipeOnce(kind: K, key: string, send: () => Promise<Wiped<K> | null>, control: HTMLButtonElement): Promise<void> {
    const about = aboutRow(key);
    setBusy(control, true);
    let wiped: Wiped<K> | null;
    try {
      wiped = await send();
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
        if (loaded !== null) about.say({ outcome, text: words.wipeConflict(kind, loaded), close, still });
        return;
      }
      // The server runs a newer build and answered: the row is wiped, and
      // this page cannot read it (build.ts). Never "not wiped".
      if (outcome === "updated") return void about.say({ outcome, text: t("app.outdated"), close, still });
      about.say({
        outcome,
        text: outcome === "unsure" ? words.wipeUnsure(kind) : words.wipeFailed(kind),
        close,
        still,
        again: { label: t("message.again"), onClick: () => void wipe(kind, key, send, control) },
      });
      return;
    }
    // Its message and its undo belong to this list.
    if (!still()) return;
    about.done();
    redraw();
    if (wiped === null) return;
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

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
// - The keyboard never falls to the page (H1 of the UI review of 3.9a):
//   after Wis it goes to the same action in the row that took the place of
//   the wiped one (keepingFocus); a wipe with the keyboard puts it on the
//   undo, and back in the list once the message goes; after the undo it is
//   on Wis of the row that came back.
import { formatList } from "@turfer/i18n";
import { type FailureCode, failureOf } from "./api.ts";
import type { App, Still } from "./app.ts";
import { setBusy } from "./components/button.ts";
import { type Held, heldAt, heldHeading, keepingFocus } from "./components/list.ts";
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
  // "Rit gewist", "3 ritten gewist"; and "Rit teruggezet".
  wiped: (counts: Counts<K>) => string;
  restored: (counts: Counts<K>) => string;
  // A wipe of one row that did not go: no answer, another device was first
  // (by its code, and whether the list could load again), or another
  // refusal.
  wipeUnsure: (kind: K) => string;
  wipeConflict: (kind: K, loaded: boolean, code: FailureCode) => string;
  wipeFailed: (kind: K) => string;
  // An undo of one row that did not come back.
  notBack: (kind: K, why: NotBack, loaded: boolean, code: FailureCode) => string;
  // How many rows of each kind, in words: "2 ritten", "1 route en 1 lijn".
  many: (counts: Counts<K>) => string;
  // Whether the list could load again, in its words: "Je ritten zijn
  // opnieuw geladen."
  reloaded: (loaded: boolean) => string;
}

export interface WipeUndoOptions<K extends string> {
  app: App;
  still: Still;
  words: WipeWords<K>;
  // Draws the list as the book has it now. It hears the key of the control
  // the keyboard is on, to leaf to the part of the list that holds its row.
  redraw: (held: string | null) => void;
  // The controls of the list on show, each by a key that says what it is for
  // ("r1 wipe"), and the block the list is drawn in, which stays: the
  // keyboard follows them (keepingFocus in components/list.ts).
  controls: () => ReadonlyMap<string, HTMLElement>;
  within: () => HTMLElement;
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

// Whether a click came from a key on a focused button (or a screen reader),
// not from a pointer: a pointer counts its clicks, a key does not.
const byKeyboard = (control: HTMLElement, event: MouseEvent | undefined) => event?.detail === 0 && document.activeElement === control;


export function wipeUndo<K extends string>({ app, still, words, redraw, reload, explain, controls, within }: WipeUndoOptions<K>) {
  const { t, locale } = app;
  const close = t("message.close");
  const total = (counts: Counts<K>) => [...counts.values()].reduce((sum, count) => sum + count, 0);
  // An undo of more rows of which some or none came back, the same on every
  // list: how many came back, and of the others how many for each reason,
  // so that a row refused for good is never said to be only not sure, or
  // the other way round (Codex on #94); whether the same undo is offered
  // again for some, and whether the list loaded again (null when it did not
  // need to). "1 rit teruggezet. Niet teruggezet: 1 rit op een ander toestel
  // gewijzigd. Niet zeker voor 1 rit: er kwam geen antwoord. Probeer het
  // opnieuw. Je ritten zijn opnieuw geladen." Without an answer a row may be
  // back: it is never counted as not back (rule 7).
  const notAllBack = (back: Counts<K>, notBack: Map<NotBack, Counts<K>>, again: boolean, loaded: boolean | null): string => {
    const sure = (["notNow", "waits", "conflict", "gone", "refused"] as const).flatMap((reason) => {
      const counts = notBack.get(reason);
      return counts && total(counts) > 0 ? [t(`undo.notBackAs.${reason}`, { what: words.many(counts) })] : [];
    });
    const unsure = notBack.get("unsure");
    return [
      total(back) > 0 ? t("undo.back", { back: words.many(back) }) : null,
      sure.length > 0 ? t("undo.notBack", { which: formatList(sure, locale) }) : null,
      unsure && total(unsure) > 0 ? t("undo.unsureOf", { what: words.many(unsure) }) : null,
      again ? t("undo.again") : null,
      loaded === null ? null : words.reloaded(loaded),
    ]
      .filter((part) => part !== null)
      .join(" ");
  };
  // The rows the message on show offers to bring back, and that message.
  // The keyboard goes back to where it was held before that message took it.
  let group: { rows: Wiped<K>[]; message: HTMLElement | null; back: Held | null } | null = null;
  const said = writeMessages();
  // What was said of the wipe of each row, by its key: a later wipe of the
  // same row, from its message or from its own button, takes its place, and
  // once one went through, "not sure" never comes back.
  const ofRow = new Map<string, ReturnType<typeof writeMessages>>();
  const aboutRow = (key: string) => ofRow.get(key) ?? ofRow.set(key, writeMessages()).get(key)!;
  // The rows whose wipe is on its way, by their key.
  const busy = new Set<string>();
  // The key of the control each wiped row had, as Wis: the keyboard goes
  // back to it once the row is back.
  const controlOf = new WeakMap<Wiped<K>, string>();
  const keyOf = (control: Element | null) => [...controls()].find(([, each]) => each === control)?.[0] ?? null;
  // Draws the list, with the keyboard on the control named, or where it is.
  const draw = (held: Held | string | null = null) => keepingFocus(controls, redraw, { held, within: within() });
  // Puts the keyboard on the control named, after the list drew itself, as
  // after loading again.
  const settle = (held: Held | string | null) => keepingFocus(controls, () => undefined, { held, within: within() });

  // Brings rows back, the last one first, and says what became of them. The
  // writes go on for someone who went elsewhere meanwhile: an undo that was
  // clicked is done, and only what the list would say is left out (part 2).
  async function bringBack(rows: Wiped<K>[], about = writeMessages()): Promise<void> {
    // Where the keyboard is when the undo starts: once it is through, the
    // keyboard goes to the row that came back only if it is still there, or
    // on the page it fell to. The visitor who went on meanwhile, into the
    // header or onto another ride, keeps it there (CodeRabbit on #104).
    const started = document.activeElement;
    const startedAt = keyOf(started);
    const stillOurs = () => {
      const now = document.activeElement;
      return now === null || now === document.body || now === started || (startedAt !== null && keyOf(now) === startedAt);
    };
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
    // The keyboard goes to Wis of the row that came back, the last one
    // wiped, unless it went elsewhere meanwhile.
    const lastBack = [...rows].reverse().find((row) => back.includes(row));
    const onBack = () => (lastBack && stillOurs() ? (controlOf.get(lastBack) ?? null) : null);
    if (failed.length === 0 && remarks.size === 0) {
      draw(onBack());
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
      settle(onBack());
    } else draw(onBack());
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
              : notAllBack(countsOf(back), new Map([...reasons].map(([why, which]) => [why, countsOf(which)])), again.length > 0, loaded),
            ...notes,
          ].join(" ");
    about.say({ outcome, text, close, still, again: { label: t("message.again"), onClick: () => void bringBack(again, about) } });
  }

  // Wipes one row, known by its key: send wipes it, and gives the row as it
  // can come back, or null when the list said itself what happened (tell)
  // and nothing is to undo.
  // The click on the control, if any: a wipe with the keyboard puts the
  // keyboard on its undo.
  async function wipe(kind: K, key: string, send: (tell: Tell) => Promise<Wiped<K> | null>, control: HTMLButtonElement, event?: MouseEvent): Promise<void> {
    // One wipe of a row at a time. A try from its message while one from its
    // own button is on its way would answer out of order, and an older
    // failure could take the place of a newer success (Codex on #94).
    if (busy.has(key)) return;
    busy.add(key);
    try {
      await wipeOnce(kind, key, send, control, event);
    } finally {
      busy.delete(key);
    }
  }

  async function wipeOnce(kind: K, key: string, send: (tell: Tell) => Promise<Wiped<K> | null>, control: HTMLButtonElement, event?: MouseEvent): Promise<void> {
    const about = aboutRow(key);
    const tryAgain = { label: t("message.again"), onClick: () => void wipe(kind, key, send, control) };
    const tell: Tell = (outcome, text, again = false) => void about.say({ outcome, text, close, still, ...(again ? { again: tryAgain } : {}) });
    // Where the keyboard is when the wipe begins: the control is off while it
    // waits, and loses the focus.
    const keyboard = byKeyboard(control, event);
    const held = document.activeElement === control ? heldAt(controls(), control, within()) : null;
    // Where the keyboard is by the time the wipe is through: still with the
    // wipe (on the control, on the page it fell to, or where a drawing of
    // the list meanwhile put it, on the same action of another row: ours),
    // or where the visitor put it, who went on meanwhile, as into the
    // calendar or the menu (review of Codex on #104). The keyboard follows
    // the control only while it is ours, and stays where it is otherwise.
    const actionOf = (key: string) => key.split(" ").at(-1);
    const whose = (): { at: Held | string | null; ours: boolean } => {
      const now = document.activeElement;
      // On the undo of the wipe before, whose message this one counts along
      // in: its message takes the keyboard, back to where that one came from.
      if (group?.message?.contains(now) && toastShown(group.message)) return { at: group.back, ours: true };
      if (now === null || now === document.body || now === control) return { at: held, ours: held !== null };
      const key = keyOf(now);
      return { at: key, ours: key !== null && held !== null && actionOf(key) === actionOf(held.key) };
    };
    const follow = () => whose().at;
    setBusy(control, true);
    let wiped: Wiped<K> | null;
    try {
      wiped = await send(tell);
    } catch (error) {
      setBusy(control, false);
      if (held !== null && (document.activeElement === null || document.activeElement === document.body) && control.isConnected) control.focus();
      if (!still()) return;
      const code = failureOf(error);
      const outcome = outcomeOf(code);
      if (outcome === "signedOut") return app.session.expired();
      if (outcome === "conflict") {
        // Another device changed the row, or wiped it, since the list loaded:
        // a wipe on the version this list saw stays refused. The list loads
        // again, and the message waits for that, since it says what happened.
        const loaded = await reload();
        if (loaded !== null) {
          settle(follow());
          about.say({ outcome, text: words.wipeConflict(kind, loaded, code), close, still });
        }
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
    if (!still() || wiped === null) {
      if (wiped === null) settle(follow());
      return;
    }
    about.done();
    if (held !== null) controlOf.set(wiped, held.key);
    // The undo takes the keyboard only from a wipe with the keyboard, and
    // only while the keyboard is still with it.
    const { at, ours } = whose();
    draw(at);
    // Where the keyboard landed: it goes back there once the message goes,
    // held with its place, since another wipe may take that very row before
    // (CodeRabbit on #104).
    const landed = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const landedAt = heldAt(controls(), landed, within()) ?? heldHeading(landed, within());
    // Counted along while the message of the last wipe is still on show.
    const rows = group && toastShown(group.message) ? [...group.rows, wiped] : [wiped];
    const mine = { rows, message: null as HTMLElement | null, back: landedAt };
    group = mine;
    mine.message = said.say({
      outcome: "kept",
      plain: true,
      text: words.wiped(countsOf(rows)),
      close,
      still,
      action: {
        label: t("message.undo"),
        onClick: () => {
          if (group === mine) group = null;
          void bringBack(rows);
        },
      },
      ...(keyboard && ours
        ? {
            focus: {
              back: () => {
                if (landed?.isConnected) landed.focus();
                else settle(landedAt);
              },
            },
          }
        : {}),
    });
  }

  return { wipe };
}

// What a form that writes does around a save, the same in the ride form and
// the route maker: each id made once, the words for a write that is not
// kept, and the message that offers to sign in again. Each form had its own
// copy (tests/web/shared-modules.test.ts). What became of a write comes
// from outcome.ts, the log of a try from pending-write.ts and the message
// from components/write-message.ts (api/client.md, part 11); the words stay
// those of the form.
import type { FailureCode } from "./api.ts";
import type { App, Still } from "./app.ts";
import type { Key } from "@turfer/i18n";
import { sayWrite } from "./components/write-message.ts";
import type { Outcome } from "./outcome.ts";

// The id of each thing a save makes, a ride, a route, a line or a stop, made
// once and kept over every try: when the server made it and its answer got
// lost, the next try sends the same id and finds it made, instead of a
// second one (api/client.md, rule 1). made: what each id is for, to forget
// the ones wiped since (forgetWiped).
export function idsOnce(newId: () => string): { made: Map<string, string>; idFor: (what: string) => string } {
  const made = new Map<string, string>();
  return { made, idFor: (what) => made.get(what) ?? made.set(what, newId()).get(what) ?? "" };
}

// The words of a form for a write that is not kept.
export interface NotKept {
  // No answer, before the write that matters was sent.
  unsure: Key;
  // The form stays; the next screen shows sign-in. A screen that shows
  // sign-in at once, as the import does, has none.
  signedOut?: Key;
  // A refusal without words of its own: the server answered, so the
  // connection is not what failed.
  refused: Key;
  // Words of their own, by the code of a refusal.
  codes: Partial<Record<FailureCode, Key>>;
}

// Why a write is not kept: by what became of it first (outcome.ts), then by
// the code. A newer build answered: this page cannot read what it kept, and a
// new load of the page can (build.ts).
export function notKeptText(t: App["t"], { code, outcome }: { code: FailureCode; outcome: Exclude<Outcome, "kept"> }, words: NotKept): string {
  if (outcome === "unsure") return t(words.unsure);
  if (outcome === "updated") return t("app.outdated");
  if (outcome === "signedOut" && words.signedOut) return t(words.signedOut);
  return t(words.codes[code] ?? words.refused);
}

// Beside the sentence of the form, a message that stays offers to sign in
// again; the form stays until it is clicked, so that what is typed can still
// be copied first (Beslissingen 2026-12-27, choice 8).
export function saySignedOut(app: Pick<App, "t" | "session">, still: Still): void {
  const { t } = app;
  sayWrite({
    outcome: "signedOut",
    text: t("signIn.formStays"),
    close: t("message.close"),
    still,
    signIn: { label: t("signIn.again"), onClick: () => app.session.expired(), asked: true },
  });
}

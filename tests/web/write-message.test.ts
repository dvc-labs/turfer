// @vitest-environment happy-dom
// One way to say what became of a write (api/client.md, part 11): one kind of
// message per outcome, the same write offered again only where it may go
// through, never on a screen that is no longer on show (and so never over
// sign-in), and a message about a write that a later try made untrue never
// comes back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToast, showToast } from "../../apps/web/src/components/toast.ts";
import { keepWhatIsSaid, kindOf, sayKept, sayWrite, takeWhatWasKept, writeMessages } from "../../apps/web/src/components/write-message.ts";
import type { Outcome } from "../../apps/web/src/outcome.ts";

const close = "Sluiten";
const onShow = () => true;
const toasts = () => [...document.querySelectorAll<HTMLElement>(".toast")];
const texts = () => toasts().map((toast) => toast.querySelector(".toast__text")?.textContent);
const buttons = () => [...(toasts()[0]?.querySelectorAll<HTMLButtonElement>(".toast__body button") ?? [])].map((button) => button.textContent);
const cross = () => toasts()[0]?.querySelector<HTMLButtonElement>(".button--close");
const signIn = (asked: boolean, onClick = () => undefined) => ({ label: "Opnieuw aanmelden", onClick, asked });

beforeEach(() => {
  vi.useFakeTimers();
  document.body.replaceChildren();
  clearToast();
});
afterEach(() => {
  clearToast();
  vi.useRealTimers();
});

describe("what a screen says of a write", () => {
  // Green for kept, orange for not sure, red for what was not written: the
  // same on every screen, so it is learnt once (3.9b, choice 4).
  it.each([
    ["kept", "toast--success"],
    ["unsure", "toast--warning"],
    ["updated", "toast--warning"],
    ["signedOut", "toast--error"],
    ["conflict", "toast--error"],
    ["refused", "toast--error"],
    ["refusedForNow", "toast--error"],
  ] satisfies [Outcome, string][])("says %s in a message of one kind: %s", (outcome, kind) => {
    sayWrite({ outcome, text: "Over de rit.", close, still: onShow, signIn: signIn(true) });

    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]?.classList.contains(kind)).toBe(true);
    expect(texts()).toEqual(["Over de rit."]);
  });

  // Rule 9: a write that may still go through is offered again from its
  // message, which stays and comes back after a newer one. Where it can
  // never go through, the offer would be a lie.
  it.each([
    ["unsure", true],
    ["refusedForNow", true],
    ["updated", false],
    ["conflict", false],
    ["refused", false],
  ] satisfies [Outcome, boolean][])("offers the same write again after %s: %s", (outcome, offered) => {
    const again = vi.fn();
    sayWrite({ outcome, text: "Over de rit.", close, still: onShow, again: { label: "Opnieuw proberen", onClick: again } });

    expect(buttons()).toEqual(offered ? ["Opnieuw proberen"] : []);
    if (!offered) return;
    showToast({ kind: "success", text: "Rit bewaard", close });
    vi.advanceTimersByTime(3_000);
    expect(texts()).toEqual(["Over de rit."]);
    toasts()[0]?.querySelector<HTMLButtonElement>(".toast__body button")?.click();
    expect(again).toHaveBeenCalledOnce();
  });

  // A wipe went through, but it is no good news: a plain message, without
  // the green check (Beslissingen, 2026-12-27).
  it("says a write that went through plainly where its news is no good news", () => {
    sayWrite({ outcome: "kept", plain: true, text: "Rit gewist", close, still: onShow });

    expect(toasts()[0]?.className).not.toContain("toast--success");
    expect(toasts()[0]?.querySelector(".toast__mark")).toBeNull();
    clearToast();
    sayWrite({ outcome: "unsure", plain: true, text: "Niet zeker.", close, still: onShow });
    expect(toasts()[0]?.className).toContain("toast--warning");
  });

  it("carries the action of a write that went through, such as the undo of a wipe, for a few seconds", () => {
    const undo = vi.fn();
    sayWrite({ outcome: "kept", text: "Rit gewist", close, still: onShow, action: { label: "Ongedaan maken", onClick: undo } });

    expect(buttons()).toEqual(["Ongedaan maken"]);
    vi.advanceTimersByTime(8_000);
    expect(toasts().filter((toast) => toast.classList.contains("toast--shown"))).toEqual([]);
  });

  // An answer that comes after the visitor went on, or after sign-in took the
  // place of the screen, belongs to nobody on show (rule 5, part 6).
  it.each(["kept", "unsure", "conflict", "signedOut"] satisfies Outcome[])("says nothing of %s on a screen that is no longer on show", (outcome) => {
    const go = vi.fn();
    expect(sayWrite({ outcome, text: "Over de rit.", close, still: () => false, signIn: signIn(false, go) })).toBeNull();

    expect(toasts()).toEqual([]);
    expect(go).not.toHaveBeenCalled();
  });

  // Rule 6: nobody is signed in any more. A list has nothing to lose and
  // shows sign-in at once. A form holds what was typed: it stays, and its
  // message offers sign-in, so that what is typed can still be copied first
  // (3.9b, choice 8).
  it("shows sign-in at once on a screen that holds nothing typed", () => {
    const go = vi.fn();
    expect(sayWrite({ outcome: "signedOut", text: "Je bent niet meer aangemeld.", close, still: onShow, signIn: signIn(false, go) })).toBeNull();

    expect(go).toHaveBeenCalledOnce();
    expect(toasts()).toEqual([]);
  });

  it("offers sign-in in a message that stays on a screen that holds what was typed", () => {
    const go = vi.fn();
    sayWrite({ outcome: "signedOut", text: "De rit is niet bewaard: je bent niet meer aangemeld.", close, still: onShow, signIn: signIn(true, go) });

    expect(buttons()).toEqual(["Opnieuw aanmelden"]);
    expect(go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(texts()).toEqual(["De rit is niet bewaard: je bent niet meer aangemeld."]);
    toasts()[0]?.querySelector<HTMLButtonElement>(".toast__body button")?.click();
    expect(go).toHaveBeenCalledOnce();
  });

  // A message that may come late on any screen, such as one about the theme,
  // waits for its turn behind an error or the offer of another write.
  // A form that kept what it holds goes to its list, and says it there: the
  // screen that said it is no longer on show by then, but the message is
  // about what it just did (styles.md, Van scherm tot scherm). Before, each
  // form called showToast itself after it went.
  it("says a write that went through on the screen the form goes to", () => {
    let shown = true;
    const went: string[] = [];
    sayWrite({ outcome: "kept", text: "Rit bewaard", close, still: () => shown, goes: () => ((shown = false), went.push("/app/rides")) });

    expect(went).toEqual(["/app/rides"]);
    expect(texts()).toEqual(["Rit bewaard"]);
    expect(toasts()[0]?.classList.contains("toast--success")).toBe(true);
  });

  // A page that runs an older build loads anew for the next screen
  // (router.ts): what a save said on its way there went with the old page,
  // and "Rit bewaard" never showed (found in a review of the whole code).
  // The router keeps it in the tab before it loads; the new page says it
  // once.
  // The new page takes it once, with the sign-in mark of the tabs when it
  // was kept: main.ts says it only on a screen of the same session
  // (CodeRabbit on the repair).
  it("is kept with the sign-in mark, and taken and said once after the page loads anew", () => {
    sessionStorage.clear();
    sayWrite({ outcome: "kept", text: "Rit bewaard", close, still: onShow, goes: () => keepWhatIsSaid("mark-1") });
    // The new load: a page of its own.
    clearToast();
    document.body.replaceChildren();
    const kept = takeWhatWasKept();

    expect(kept).toEqual({ kind: "success", text: "Rit bewaard", mark: "mark-1" });
    expect(takeWhatWasKept()).toBeNull();
    if (kept) sayKept(kept, close);
    expect(texts()).toEqual(["Rit bewaard"]);
    expect(toasts()[0]?.classList.contains("toast--success")).toBe(true);
  });

  it("keeps nothing for a load after a step that stayed within the page, nor a message with an action", () => {
    sessionStorage.clear();
    sayWrite({ outcome: "kept", text: "Rit bewaard", close, still: onShow, goes: () => undefined });
    keepWhatIsSaid("mark-1");
    sayWrite({ outcome: "kept", text: "Gewist", close, still: onShow, action: { label: "Ongedaan maken", onClick: () => undefined }, goes: () => keepWhatIsSaid("mark-1") });

    expect(takeWhatWasKept()).toBeNull();
  });

  it("neither goes nor says anything once the form was left before", () => {
    const goes = vi.fn();
    sayWrite({ outcome: "kept", text: "Rit bewaard", close, still: () => false, goes });

    expect(goes).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  it("lets a message that may come late wait for its turn", () => {
    let holds = true;
    sayWrite({ outcome: "refusedForNow", text: "Niet teruggezet.", close, still: onShow, again: { label: "Opnieuw proberen", onClick: () => undefined } });
    sayWrite({ outcome: "unsure", text: "Thema niet zeker.", close, still: () => holds, waits: true });
    expect(texts()).toEqual(["Niet teruggezet."]);
    cross()?.click();
    expect(texts()).toEqual(["Thema niet zeker."]);
    cross()?.click();

    sayWrite({ outcome: "conflict", text: "Niet gewist.", close, still: onShow });
    sayWrite({ outcome: "refused", text: "Thema niet bewaard.", close, still: () => holds, waits: true });
    holds = false;
    cross()?.click();
    expect(toasts()).toEqual([]);
  });
});

// One kind of message per outcome, in a message and above the buttons of a
// form alike (L8 of the UI review of 3.9a).
describe("the kind of message of an outcome", () => {
  it("is good news for kept, a warning for not sure and a newer build, and an error for the rest", () => {
    const outcomes: Outcome[] = ["kept", "unsure", "updated", "signedOut", "conflict", "refusedForNow", "refused"];

    expect(outcomes.map(kindOf)).toEqual(["success", "warning", "warning", "error", "error", "error", "error"]);
  });
});

describe("the messages about one write over its tries", () => {
  // A new message about the same write takes the place of the one before,
  // which never comes back: "not sure" from the first try is untrue once the
  // second one says what happened.
  it("says only the latest of one write, and never brings an earlier one back", () => {
    const about = writeMessages();
    about.say({ outcome: "unsure", text: "Niet zeker of de rit gewist is.", close, still: onShow, again: { label: "Opnieuw proberen", onClick: () => undefined } });
    about.say({ outcome: "conflict", text: "Niet gewist: op een ander toestel gewijzigd.", close, still: onShow });

    expect(texts()).toEqual(["Niet gewist: op een ander toestel gewijzigd."]);
    cross()?.click();
    vi.advanceTimersByTime(60_000);
    expect(toasts()).toEqual([]);
  });

  // A later try that went through closes what was said of the earlier ones,
  // also while another message is on show and it waits to come back
  // (the theme, closeToast, since turfer#86).
  it("closes what it said once a later try went through, also while that message is set aside", () => {
    const about = writeMessages();
    about.say({ outcome: "unsure", text: "Niet zeker of je thema bewaard is.", close, still: onShow, again: { label: "Opnieuw proberen", onClick: () => undefined } });
    about.done();
    expect(toasts()).toEqual([]);

    about.say({ outcome: "unsure", text: "Niet zeker of je thema bewaard is.", close, still: onShow, again: { label: "Opnieuw proberen", onClick: () => undefined } });
    showToast({ kind: "success", text: "Rit bewaard", close });
    about.done();
    vi.advanceTimersByTime(3_000);
    expect(toasts().filter((toast) => toast.classList.contains("toast--shown"))).toEqual([]);
  });

  // It closes its own message, never one of something else that took its
  // place.
  it("leaves the message of something else alone", () => {
    const about = writeMessages();
    about.say({ outcome: "refused", text: "Thema niet bewaard.", close, still: onShow });
    showToast({ kind: "error", text: "De rit is niet teruggezet.", close });
    about.done();

    expect(texts()).toEqual(["De rit is niet teruggezet."]);
  });
});

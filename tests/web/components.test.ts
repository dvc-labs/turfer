// @vitest-environment happy-dom
// The basic components every screen builds on: button, form field with its
// error, confirmation dialog, message and empty state, and the page
// skeleton.
// Each one is accessible: a role, a name, and the link between a field and
// its error.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { button, closeButton } from "../../apps/web/src/components/button.ts";
import { choiceGroup } from "../../apps/web/src/components/choice-group.ts";
import { celebrate } from "../../apps/web/src/components/confetti.ts";
import { confirmDialog } from "../../apps/web/src/components/dialog.ts";
import { emptyState } from "../../apps/web/src/components/empty-state.ts";
import { loadingState } from "../../apps/web/src/components/loading-state.ts";
import { field } from "../../apps/web/src/components/field.ts";
import { clearToast, closeToast, showToast, toastShown } from "../../apps/web/src/components/toast.ts";
import { renderPage, showThemeChoice } from "../../apps/web/src/components/page.ts";
import { text } from "../../apps/web/src/components/text.ts";
import { createTranslator } from "@turfer/i18n";

describe("button", () => {
  it("is a real button that does not submit by accident", () => {
    const click = vi.fn();
    const primary = button({ label: "Opslaan", onClick: click });
    primary.click();

    expect(primary.tagName).toBe("BUTTON");
    expect(primary.type).toBe("button");
    expect(primary.textContent).toBe("Opslaan");
    expect(primary.className).toBe("button button--primary");
    expect(click).toHaveBeenCalledOnce();
  });

  // The cross of a message: drawn by Turfer, named for a screen reader.
  it("closes with a cross that has a name but no letters", () => {
    const close = vi.fn();
    const cross = closeButton({ name: "Sluiten", onClick: close });
    cross.click();

    expect(cross.type).toBe("button");
    expect(cross.getAttribute("aria-label")).toBe("Sluiten");
    expect(cross.textContent).toBe("");
    expect(cross.className).toBe("button button--close");
    expect(close).toHaveBeenCalledOnce();
  });

  it("comes in a secondary and a dangerous kind", () => {
    expect(button({ label: "Terug", kind: "secondary" }).className).toBe("button button--secondary");
    expect(button({ label: "Wissen", kind: "danger" }).className).toBe("button button--danger");
  });
});

describe("form field", () => {
  it("links its label, and its error once there is one", () => {
    const distance = field({ label: "Afstand", name: "distance", type: "number" });
    document.body.replaceChildren(distance.root);

    expect(distance.input.labels?.[0]?.textContent).toBe("Afstand");
    expect(distance.input.getAttribute("aria-invalid")).toBeNull();

    distance.setError("Vul een afstand in.");
    const error = document.getElementById(distance.input.getAttribute("aria-describedby") ?? "");
    expect(distance.input.getAttribute("aria-invalid")).toBe("true");
    expect(error?.textContent).toBe("Vul een afstand in.");

    distance.setError(null);
    expect(distance.input.getAttribute("aria-invalid")).toBeNull();
    expect(error?.textContent).toBe("");
  });

  it("gives every field its own id", () => {
    expect(field({ label: "A", name: "a" }).input.id).not.toBe(field({ label: "A", name: "a" }).input.id);
  });
});

describe("confirmation dialog", () => {
  beforeEach(() => document.body.replaceChildren());

  const ask = () =>
    confirmDialog({ title: "Rit wissen?", text: "Je kunt dit even ongedaan maken.", confirm: "Wissen", cancel: "Annuleren" });

  it("is a modal dialog with a title, and focuses the safe choice", () => {
    void ask();
    const dialog = document.querySelector("dialog");

    expect(dialog?.open).toBe(true);
    expect(document.getElementById(dialog?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("Rit wissen?");
    expect(document.activeElement?.textContent).toBe("Annuleren");
  });

  it.each([
    ["Wissen", true],
    ["Annuleren", false],
  ])("answers %s with %s and goes away", async (label, answer) => {
    const result = ask();
    const choice = [...document.querySelectorAll("dialog button")].find((b) => b.textContent === label);
    (choice as HTMLButtonElement).click();

    expect(await result).toBe(answer);
    expect(document.querySelector("dialog")).toBeNull();
  });

  // The main action comes first, on every screen and in every dialog.
  it("puts its answer first and the way out after it", () => {
    void ask();

    expect([...document.querySelectorAll("dialog button")].map((choice) => choice.textContent)).toEqual(["Wissen", "Annuleren"]);
  });

  it("answers no when closed with Escape", async () => {
    const result = ask();
    document.querySelector("dialog")?.dispatchEvent(new Event("cancel", { cancelable: true }));

    expect(await result).toBe(false);
  });
});

// One system for every message about what just happened, as in the prototype:
// a flat block at the bottom of the screen, the colours of the page turned
// around. Good news goes away by itself; a warning or an error stays until it
// is closed. Every message has the same cross to close it.
describe("message", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.replaceChildren();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const toasts = () => [...document.querySelectorAll<HTMLElement>(".toast")];
  const shown = () => toasts().filter((toast) => toast.classList.contains("toast--shown"));
  const cross = () => toasts()[0]?.querySelector<HTMLButtonElement>(".button--close");

  // A message that a later event makes untrue, such as "not kept" after a
  // choice that was kept after all, can be closed by whoever showed it. Only
  // that message, and only while it is on show: never one that took its
  // place, and a message about the whole page comes back as after the cross.
  it("closes the one message it is asked to close, and only while that one is on show", () => {
    const texts = () => toasts().map((toast) => toast.querySelector(".toast__text")?.textContent);
    const mine = showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten" });
    closeToast(mine);
    expect(toasts()).toEqual([]);

    const earlier = showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten" });
    showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });
    closeToast(earlier);
    expect(texts()).toEqual(["Dat lukte niet."]);
    cross()?.click();

    showToast({ kind: "warning", lasting: true, text: "Turfer is bijgewerkt.", close: "Sluiten" });
    const over = showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten" });
    closeToast(over);
    expect(texts()).toEqual(["Turfer is bijgewerkt."]);
    cross()?.click();
    expect(toasts()).toEqual([]);
  });

  // Closing a message that another took the place of changes nothing: the
  // message on show still goes by itself when its time is up.
  it("leaves the message that took the place of the closed one to go by itself", () => {
    const old = showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten" });
    showToast({ kind: "success", text: "Rit bewaard", close: "Sluiten" });
    closeToast(old);
    vi.advanceTimersByTime(3_000);
    expect(shown()).toEqual([]);

    const older = showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten" });
    showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: () => undefined }, close: "Sluiten" });
    closeToast(older);
    vi.advanceTimersByTime(8_000);
    expect(shown()).toEqual([]);
  });

  // An undo needs time to be read and reached: a message with an action
  // stays 8 s, a plain one 2.6 s (Beslissingen 2026-12-30).
  it("stays 8 s with an action, and 2.6 s without", () => {
    showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: () => undefined }, close: "Sluiten" });
    vi.advanceTimersByTime(7_900);
    expect(shown()).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(shown()).toEqual([]);

    showToast({ text: "Rit bewaard", close: "Sluiten" });
    vi.advanceTimersByTime(2_500);
    expect(shown()).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(shown()).toEqual([]);
  });

  // A wipe from the keyboard puts the keyboard on its undo (H1 of the UI
  // review of 3.9a): the message is at the end of the page, some 29 presses
  // of Tab away, and gone after its time. The action names what it is about,
  // and the keyboard goes back to where it came from when the message goes:
  // by its cross, Escape or its action.
  describe("that takes the keyboard", () => {
    const keyboardOn = () => {
      const back = vi.fn();
      const undo = vi.fn();
      const message = showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: undo }, close: "Sluiten", focus: { back } });
      const action = message.querySelector<HTMLButtonElement>(".toast__body .button");
      return { back, undo, message, action };
    };

    it("puts the keyboard on its action, which names what it is about", () => {
      const { message, action } = keyboardOn();

      expect(document.activeElement).toBe(action);
      expect(action?.textContent).toBe("Ongedaan maken");
      const about = document.getElementById(action?.getAttribute("aria-describedby") ?? "");
      expect(about?.textContent).toBe("Rit gewist");
      expect(message.contains(about)).toBe(true);
    });

    it("stays while the keyboard is on it", () => {
      keyboardOn();
      vi.advanceTimersByTime(60_000);

      expect(shown()).toHaveLength(1);
    });

    it("gives the keyboard back when it is closed with Escape", () => {
      const { back, message } = keyboardOn();
      message.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

      expect(back).toHaveBeenCalledTimes(1);
      expect(shown()).toEqual([]);
    });

    it("gives the keyboard back when it is closed with its cross", () => {
      const { back } = keyboardOn();
      cross()?.click();

      expect(back).toHaveBeenCalledTimes(1);
    });

    it("gives the keyboard back before its action runs, so that the action can take it on", () => {
      const { back, undo, action } = keyboardOn();
      const order: string[] = [];
      back.mockImplementation(() => order.push("back"));
      undo.mockImplementation(() => order.push("undo"));
      action?.click();

      expect(order).toEqual(["back", "undo"]);
    });

    it("gives the keyboard back when another message takes its place", () => {
      const { back } = keyboardOn();
      showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });

      expect(back).toHaveBeenCalledTimes(1);
    });

    it("leaves the keyboard where it is once it went elsewhere", () => {
      const { back } = keyboardOn();
      const elsewhere = button({ label: "Elders" });
      document.body.append(elsewhere);
      elsewhere.focus();
      cross()?.click();

      expect(back).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(elsewhere);
    });
  });

  // Escape closes any message the keyboard is in, as the cross does.
  it("closes with Escape while the keyboard is in it", () => {
    const message = showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten" });
    message.querySelector<HTMLButtonElement>(".button--close")?.focus();
    message.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    expect(toasts()).toEqual([]);
  });

  // A message that may wait, such as one about the theme in the header,
  // steps aside for an error or a message with an action on show, such as
  // "Opnieuw proberen" after an undo that failed: that one is the only way
  // back to what it is about. It shows once that one is gone, if it still
  // holds then; closed before, it never shows.
  it("lets a message that may wait step aside for an error or an action, and shows it after, if it still holds", () => {
    const texts = () => toasts().map((toast) => toast.querySelector(".toast__text")?.textContent);
    showToast({ kind: "error", text: "Ongedaan maken lukte niet.", action: { label: "Opnieuw proberen", onClick: () => undefined }, close: "Sluiten" });
    showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten", waits: { still: () => true } });
    expect(texts()).toEqual(["Ongedaan maken lukte niet."]);
    cross()?.click();
    expect(texts()).toEqual(["Niet zeker."]);
    cross()?.click();

    let holds = true;
    showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });
    showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten", waits: { still: () => holds } });
    holds = false;
    cross()?.click();
    expect(toasts()).toEqual([]);

    showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });
    const waiting = showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten", waits: { still: () => true } });
    closeToast(waiting);
    cross()?.click();
    expect(toasts()).toEqual([]);

    showToast({ text: "Je bent afgemeld.", close: "Sluiten" });
    showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten", waits: { still: () => true } });
    expect(texts()).toEqual(["Niet zeker."]);
    cross()?.click();

    // Its turn comes on another screen too, and after a message that took
    // the place of the one it waited for.
    showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: () => undefined }, close: "Sluiten" });
    showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten", waits: { still: () => true } });
    clearToast();
    expect(texts()).toEqual(["Niet zeker."]);
    cross()?.click();
    showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });
    showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten", waits: { still: () => true } });
    showToast({ text: "Rit bewaard", close: "Sluiten" });
    vi.advanceTimersByTime(3_000);
    expect(shown().map((toast) => toast.querySelector(".toast__text")?.textContent)).toEqual(["Niet zeker."]);
    cross()?.click();

    // A later message that may wait takes the place of one that waited,
    // also when it shows at once: closed, it never brings back the older.
    showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });
    showToast({ kind: "warning", text: "Niet bewaard.", close: "Sluiten", waits: { still: () => true } });
    showToast({ kind: "success", text: "Rit bewaard", close: "Sluiten" });
    const newer = showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten", waits: { still: () => true } });
    expect(texts()).toEqual(["Niet zeker."]);
    closeToast(newer);
    expect(toasts()).toEqual([]);
    // The same with the cross, and with a message about the page on show.
    showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });
    showToast({ kind: "warning", text: "Niet bewaard.", close: "Sluiten", waits: { still: () => true } });
    showToast({ text: "Je bent afgemeld.", close: "Sluiten" });
    showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten", waits: { still: () => true } });
    cross()?.click();
    expect(toasts()).toEqual([]);

    // A message no longer in the page holds nothing.
    showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });
    document.body.replaceChildren();
    showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten", waits: { still: () => true } });
    expect(texts()).toEqual(["Niet zeker."]);
    cross()?.click();

    // A message about the whole page that took the place of the one it
    // waited for gives it its turn once closed.
    showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });
    showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten", waits: { still: () => true } });
    showToast({ kind: "warning", lasting: true, text: "Turfer is bijgewerkt.", close: "Sluiten" });
    expect(texts()).toEqual(["Turfer is bijgewerkt."]);
    cross()?.click();
    expect(texts()).toEqual(["Niet zeker."]);
    cross()?.click();

    // A message about the whole page steps aside for it, and comes back.
    showToast({ kind: "warning", lasting: true, text: "Turfer is bijgewerkt.", action: { label: "Herlaad", onClick: () => undefined }, close: "Sluiten" });
    showToast({ kind: "warning", text: "Niet zeker.", close: "Sluiten", waits: { still: () => true } });
    expect(texts()).toEqual(["Niet zeker."]);
    cross()?.click();
    expect(texts()).toEqual(["Turfer is bijgewerkt."]);
    cross()?.click();
    expect(toasts()).toEqual([]);
  });

  // Another screen starts without the message of the last one.
  it("goes away at once when the screen changes", () => {
    showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });
    clearToast();

    expect(toasts()).toEqual([]);
    clearToast();
    expect(toasts()).toEqual([]);
  });

  // A page that runs an older build than the server says so once (build.ts),
  // in a message about the whole page that stays until it is closed. A
  // message about what just happened still shows, one at a time: the undo of
  // a wipe is the only way back to the note it took (review of #77). The
  // message about the page steps aside for it and comes back after.
  it("lets a message about the whole page step aside for another, and brings it back until it is closed", () => {
    const reload = vi.fn();
    const texts = () => toasts().map((toast) => toast.querySelector(".toast__text")?.textContent);
    showToast({ kind: "warning", lasting: true, text: "Turfer is bijgewerkt.", action: { label: "Herlaad", onClick: reload }, close: "Sluiten" });

    const undo = vi.fn();
    showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: undo }, close: "Sluiten" });
    expect(texts()).toEqual(["Rit gewist"]);
    toasts()[0]?.querySelector<HTMLButtonElement>(".button--text")?.click();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(texts()).toEqual(["Turfer is bijgewerkt."]);

    showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });
    vi.advanceTimersByTime(60_000);
    expect(texts()).toEqual(["Dat lukte niet."]);
    cross()?.click();
    expect(texts()).toEqual(["Turfer is bijgewerkt."]);

    showToast({ text: "Rit bewaard", close: "Sluiten" });
    vi.advanceTimersByTime(3_000);
    expect(shown().map((toast) => toast.querySelector(".toast__text")?.textContent)).toEqual(["Turfer is bijgewerkt."]);
    clearToast();
    expect(texts()).toEqual(["Turfer is bijgewerkt."]);

    cross()?.click();
    expect(toasts()).toEqual([]);
    showToast({ text: "Rit bewaard", close: "Sluiten" });
    vi.advanceTimersByTime(3_000);
    expect(shown()).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
  });

  // A message that offers the same write again, such as "Opnieuw proberen"
  // after an undo that failed, is the only way back to what it is about: the
  // note of a wiped ride. A newer message takes its place on show, as ever,
  // and it comes back once that one is gone, until it is closed, used, or
  // another screen comes (3.9b). Before, the newer message took it for good.
  it("brings a message that offers the same write again back after a newer one, until it is closed, used or the screen changes", () => {
    clearToast();
    const texts = () => toasts().map((toast) => toast.querySelector(".toast__text")?.textContent);
    const again = vi.fn();
    showToast({ kind: "error", text: "Niet teruggezet.", action: { label: "Opnieuw proberen", onClick: again }, returns: true, close: "Sluiten" });
    showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: () => undefined }, close: "Sluiten" });
    expect(texts()).toEqual(["Rit gewist"]);
    vi.advanceTimersByTime(8_000);
    expect(shown().map((toast) => toast.querySelector(".toast__text")?.textContent)).toEqual(["Niet teruggezet."]);

    // Two of them come back in turn, the newest first.
    showToast({ kind: "warning", text: "Niet zeker of de rit gewist is.", action: { label: "Opnieuw proberen", onClick: () => undefined }, returns: true, close: "Sluiten" });
    showToast({ kind: "success", text: "Rit bewaard", close: "Sluiten" });
    vi.advanceTimersByTime(3_000);
    expect(texts()).toEqual(["Niet zeker of de rit gewist is."]);
    cross()?.click();
    expect(texts()).toEqual(["Niet teruggezet."]);

    // A message about the whole page steps aside for it, and after it.
    showToast({ kind: "warning", lasting: true, text: "Turfer is bijgewerkt.", close: "Sluiten" });
    expect(texts()).toEqual(["Turfer is bijgewerkt."]);
    cross()?.click();
    expect(texts()).toEqual(["Niet teruggezet."]);

    // A message that may wait keeps waiting while it is set aside.
    showToast({ text: "Je bent afgemeld.", close: "Sluiten" });
    showToast({ kind: "warning", text: "Thema niet zeker.", close: "Sluiten", waits: { still: () => true } });
    expect(texts()).toEqual(["Je bent afgemeld."]);
    vi.advanceTimersByTime(3_000);
    expect(texts()).toEqual(["Niet teruggezet."]);

    // Used, it is gone; the one that waited gets its turn.
    toasts()[0]?.querySelector<HTMLButtonElement>(".toast__body button")?.click();
    expect(again).toHaveBeenCalledOnce();
    expect(texts()).toEqual(["Thema niet zeker."]);
    cross()?.click();

    // Another screen takes it away for good.
    showToast({ kind: "error", text: "Niet teruggezet.", action: { label: "Opnieuw proberen", onClick: () => undefined }, returns: true, close: "Sluiten" });
    showToast({ text: "Rit bewaard", close: "Sluiten" });
    clearToast();
    expect(toasts()).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(toasts()).toEqual([]);
  });

  // A message that a later try made untrue closes also while it is set
  // aside: it never comes back.
  it("closes a message that offers the same write again also while it is set aside", () => {
    clearToast();
    const earlier = showToast({ kind: "error", text: "Niet teruggezet.", action: { label: "Opnieuw proberen", onClick: () => undefined }, returns: true, close: "Sluiten" });
    showToast({ text: "Rit bewaard", close: "Sluiten" });
    closeToast(earlier);
    vi.advanceTimersByTime(3_000);

    expect(shown()).toEqual([]);
  });

  // A new message about the same write takes the place of the one before,
  // wherever that one is: on show, set aside or waiting. The older one never
  // comes back, and closing it gives no message its turn in between.
  it("takes the place of the message it replaces, which never comes back", () => {
    clearToast();
    const texts = () => toasts().map((toast) => toast.querySelector(".toast__text")?.textContent);
    const first = showToast({ kind: "warning", text: "Niet zeker.", action: { label: "Opnieuw proberen", onClick: () => undefined }, returns: true, close: "Sluiten" });
    showToast({ kind: "warning", text: "Thema niet zeker.", close: "Sluiten", waits: { still: () => true } });
    const second = showToast({ kind: "error", text: "Niet gewist.", replaces: first, close: "Sluiten" });
    expect(texts()).toEqual(["Niet gewist."]);
    cross()?.click();
    expect(texts()).toEqual(["Thema niet zeker."]);
    cross()?.click();
    expect(toasts()).toEqual([]);

    const set = showToast({ kind: "warning", text: "Niet zeker.", action: { label: "Opnieuw proberen", onClick: () => undefined }, returns: true, close: "Sluiten" });
    showToast({ text: "Je bent afgemeld.", close: "Sluiten" });
    showToast({ kind: "success", text: "Rit gewist", replaces: set, close: "Sluiten" });
    vi.advanceTimersByTime(3_000);
    expect(shown()).toEqual([]);
    expect(second.isConnected).toBe(false);
  });

  // A message that offers the same write again is set aside by another. When
  // that other is replaced by a message that must wait, nothing stays on
  // show: the one set aside comes back at once, and the one that waits keeps
  // waiting (review of Codex on #93).
  it("brings back a message that is set aside when the one on show is replaced by one that must wait", () => {
    clearToast();
    const texts = () => toasts().map((toast) => toast.querySelector(".toast__text")?.textContent);
    showToast({ kind: "error", text: "Niet teruggezet.", action: { label: "Opnieuw proberen", onClick: () => undefined }, returns: true, close: "Sluiten" });
    const shownNow = showToast({ kind: "warning", text: "Thema niet zeker.", close: "Sluiten" });
    showToast({ kind: "error", text: "Thema niet bewaard.", close: "Sluiten", replaces: shownNow, waits: { still: () => true } });

    expect(texts()).toEqual(["Niet teruggezet."]);
    cross()?.click();
    expect(texts()).toEqual(["Thema niet bewaard."]);
    cross()?.click();
    expect(toasts()).toEqual([]);
  });

  // A list counts a wipe in the message of the last one only while that
  // message is on show.
  it("says whether a message is on show", () => {
    clearToast();
    const first = showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: () => undefined }, close: "Sluiten" });
    expect(toastShown(first)).toBe(true);
    const second = showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });
    expect(toastShown(first)).toBe(false);
    expect(toastShown(second)).toBe(true);
    cross()?.click();
    expect(toastShown(second)).toBe(false);
    expect(toastShown(null)).toBe(false);
    const timed = showToast({ text: "Rit gewist", close: "Sluiten" });
    vi.advanceTimersByTime(3_000);
    expect(toastShown(timed)).toBe(false);
  });

  it("says its text politely, and goes away after a few seconds", () => {
    showToast({ text: "Je bent afgemeld.", close: "Sluiten" });

    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]?.getAttribute("role")).toBe("status");
    expect(toasts()[0]?.textContent).toBe("Je bent afgemeld.");
    expect(shown()).toHaveLength(1);

    vi.advanceTimersByTime(5_000);

    expect(shown()).toHaveLength(0);
  });

  it("shows one message at a time: a new one takes the place of the last", () => {
    showToast({ text: "Rit bewaard", close: "Sluiten" });
    showToast({ kind: "error", text: "Dat lukte niet.", close: "Sluiten" });
    showToast({ text: "Instellingen bewaard", close: "Sluiten" });

    expect(toasts().map((toast) => toast.textContent)).toEqual(["Instellingen bewaard"]);
  });

  it("can carry one action, such as undo, and goes away when it is used", () => {
    const undo = vi.fn();
    showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: undo }, close: "Sluiten" });
    toasts()[0]?.querySelector<HTMLButtonElement>(".toast__body button")?.click();

    expect(undo).toHaveBeenCalledOnce();
    expect(shown()).toHaveLength(0);
  });

  it("offers its action as the shared text button", () => {
    showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: vi.fn() }, close: "Sluiten" });

    expect(toasts()[0]?.querySelector("button")?.className).toBe("button button--text button--compact");
  });

  it("stays longer when it offers an action", () => {
    showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: vi.fn() }, close: "Sluiten" });
    vi.advanceTimersByTime(5_000);

    expect(shown()).toHaveLength(1);
  });

  // With the pointer on it and the focus in it, a message waits until both
  // have left: one of them leaving is not the end of reading.
  it("waits until both the pointer and the focus have left", () => {
    showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: vi.fn() }, close: "Sluiten" });
    const toast = toasts()[0];

    toast?.dispatchEvent(new MouseEvent("mouseenter"));
    toast?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    toast?.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(60_000);
    expect(shown()).toHaveLength(1);

    toast?.dispatchEvent(new MouseEvent("mouseenter"));
    toast?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    vi.advanceTimersByTime(60_000);
    expect(shown()).toHaveLength(1);

    toast?.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(5_000);
    expect(shown()).toHaveLength(1);
    vi.advanceTimersByTime(3_000);
    expect(shown()).toHaveLength(0);
  });

  // The focus moving from one button of the message to the other has not
  // left the message.
  it("keeps waiting while the focus moves inside it", () => {
    showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: vi.fn() }, close: "Sluiten" });
    const toast = toasts()[0];
    const [action, close] = [...(toast?.querySelectorAll("button") ?? [])];

    action?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    action?.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: close ?? null }));
    vi.advanceTimersByTime(60_000);

    expect(shown()).toHaveLength(1);
  });

  // The same cross on every message, whatever its kind: the last thing in
  // it, a real button with a name.
  it.each(["info", "success", "warning", "error"] as const)("has a cross to close it, also as %s", (kind) => {
    showToast({ kind, text: "Een bericht", action: { label: "Opnieuw", onClick: vi.fn() }, close: "Sluiten" });

    expect(toasts()[0]?.lastElementChild).toBe(cross());
    expect(cross()?.type).toBe("button");
    expect(cross()?.getAttribute("aria-label")).toBe("Sluiten");
    expect(cross()?.className).toBe("button button--close");

    cross()?.click();
    expect(shown()).toHaveLength(0);
  });

  // Who looked away for three seconds would never know what went wrong.
  it.each([
    ["error", "alert"],
    ["warning", "status"],
  ] as const)("keeps a message of the kind %s until it is closed, announced as %s", (kind, role) => {
    showToast({ kind, text: "Aanmelden is niet gelukt.", close: "Sluiten" });
    vi.advanceTimersByTime(600_000);

    expect(shown()).toHaveLength(1);
    expect(toasts()[0]?.getAttribute("role")).toBe(role);
    expect(toasts()[0]?.className).toBe(`toast toast--${kind} toast--stays toast--shown`);

    cross()?.click();
    // It took room at the end of the page; closed, it gives that room back.
    expect(toasts()).toHaveLength(0);
  });

  // A colour accent per kind, never colour alone: a mark with a sign of its
  // own before the text. A plain message has none.
  it.each([
    ["success", "toast__mark toast__mark--check"],
    ["warning", "toast__mark toast__mark--alert"],
    ["error", "toast__mark toast__mark--alert"],
  ] as const)("marks a message of the kind %s", (kind, mark) => {
    showToast({ kind, text: "Een bericht", close: "Sluiten" });
    const first = toasts()[0]?.firstElementChild;

    expect(toasts()[0]?.classList.contains(`toast--${kind}`)).toBe(true);
    expect(first?.className).toBe(mark);
    // The sign is drawn, so the message reads as its text alone.
    expect(toasts()[0]?.textContent).toBe("Een bericht");
    // For the eye only: the text and the way it is announced say it too.
    expect(first?.getAttribute("aria-hidden")).toBe("true");
  });

  it("leaves a plain message without a mark", () => {
    showToast({ text: "Je bent afgemeld.", close: "Sluiten" });

    expect(toasts()[0]?.querySelector(".toast__mark")).toBeNull();
    expect(toasts()[0]?.className).toBe("toast toast--shown");
  });

  // The text and the action share one part of the message, where the action
  // goes under the text when there is no room beside it. The cross stands
  // apart, always last.
  it("keeps the text and its action together, apart from the cross", () => {
    showToast({ kind: "error", text: "Aanmelden is niet gelukt.", action: { label: "Opnieuw", onClick: vi.fn() }, close: "Sluiten" });
    const body = toasts()[0]?.querySelector(".toast__body");

    expect([...(body?.children ?? [])].map((part) => part.textContent)).toEqual(["Aanmelden is niet gelukt.", "Opnieuw"]);
    expect([...(toasts()[0]?.children ?? [])].map((part) => part.className)).toEqual([
      "toast__mark toast__mark--alert",
      "toast__body",
      "button button--close",
    ]);
  });

  it("says good news politely, and lets it go by itself", () => {
    showToast({ kind: "success", text: "Rit bewaard", close: "Sluiten" });

    expect(toasts()[0]?.className).toBe("toast toast--success toast--shown");
    expect(toasts()[0]?.getAttribute("role")).toBe("status");
    vi.advanceTimersByTime(5_000);
    expect(shown()).toHaveLength(0);
  });

  // Time to read it, or to reach its button with the keyboard.
  it("waits while the pointer or the focus is on it", () => {
    showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: vi.fn() }, close: "Sluiten" });
    const toast = toasts()[0];

    toast?.dispatchEvent(new MouseEvent("mouseenter"));
    vi.advanceTimersByTime(60_000);
    expect(shown()).toHaveLength(1);
    toast?.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(8_000);
    expect(shown()).toHaveLength(0);

    showToast({ text: "Rit gewist", action: { label: "Ongedaan maken", onClick: vi.fn() }, close: "Sluiten" });
    toasts()[0]?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    vi.advanceTimersByTime(60_000);
    expect(shown()).toHaveLength(1);
    toasts()[0]?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    vi.advanceTimersByTime(8_000);
    expect(shown()).toHaveLength(0);
  });
});

describe("empty state", () => {
  // Its one action leads where to begin, as Nieuwe rit (M4 of the UI review
  // of 3.9a: on an iPhone SE the main action stood 891 px below the empty
  // list that named it). A link, secondary: the screen keeps one main action.
  it("has a title, a sentence and at most one action, a link to where to begin", () => {
    const empty = emptyState({ title: "Nog geen ritten", text: "Turf je eerste rit.", action: { label: "Nieuwe rit", href: "/app/rides/new" } });
    const action = empty.querySelector("a");

    expect(empty.querySelector("h2")?.textContent).toBe("Nog geen ritten");
    expect(empty.querySelector("p")?.textContent).toBe("Turf je eerste rit.");
    expect(empty.querySelectorAll("a, button")).toHaveLength(1);
    expect(action?.textContent).toBe("Nieuwe rit");
    expect(action?.getAttribute("href")).toBe("/app/rides/new");
    expect(action?.className).toBe("button button--secondary");
  });

  // In a card it is a part of that section: a heading one level below the
  // title of the card (L10 of the UI review of 3.9a: an h2 beside the h2 of
  // its card).
  it("takes a heading one level below its card when it stands in one", () => {
    const empty = emptyState({ title: "Nog geen ritten", text: "Turf je eerste rit.", level: 3 });

    expect(empty.querySelector("h2")).toBeNull();
    expect(empty.querySelector("h3")?.textContent).toBe("Nog geen ritten");
  });
});

describe("choice group", () => {
  const sizes = () =>
    choiceGroup({
      legend: "Grootte",
      name: "size",
      options: [
        { value: "s", label: "Klein" },
        { value: "m", label: "Middel" },
      ],
      value: "m",
      onChange: vi.fn(),
    });

  it("is a named group of radio buttons, with the current one checked", () => {
    const group = sizes();
    document.body.replaceChildren(group);
    const radios = [...group.querySelectorAll<HTMLInputElement>("input[type=radio]")];

    expect(group.tagName).toBe("FIELDSET");
    expect(group.querySelector("legend")?.textContent).toBe("Grootte");
    expect(radios.map((radio) => radio.labels?.[0]?.textContent)).toEqual(["Klein", "Middel"]);
    expect(radios.map((radio) => radio.name)).toEqual(["size", "size"]);
    expect(radios.map((radio) => radio.checked)).toEqual([false, true]);
  });

  it("reports the new value when another option is picked", () => {
    const onChange = vi.fn();
    const group = choiceGroup({
      legend: "Grootte",
      name: "size",
      options: [
        { value: "s", label: "Klein" },
        { value: "m", label: "Middel" },
      ],
      value: "m",
      onChange,
    });
    document.body.replaceChildren(group);
    group.querySelector<HTMLInputElement>("input[value=s]")?.click();

    expect(onChange).toHaveBeenCalledWith("s");
  });
});

// The layout of every screen: the same zones in the same order, so the same
// thing sits in the same place everywhere.
describe("the page", () => {
  // "Rit bewaard" is said while the list of rides is still loading: the page
  // that is drawn once the rides are there keeps the message on show.
  it("keeps the message that is on show when a screen is drawn again", () => {
    renderPage(t, { title: { text: "Ritten" } });
    const message = showToast({ kind: "success", text: "Rit bewaard", close: "Sluiten" });

    renderPage(t, { title: { text: "Ritten" }, content: [text("12 ritten")] });

    expect(message.isConnected).toBe(true);
    expect(document.body.lastElementChild).toBe(message);
    expect(document.querySelectorAll(".toast")).toHaveLength(1);
  });

  // Confetti for a milestone falls while the next screen loads and draws
  // itself: drawing a screen does not take it away.
  it("keeps confetti that falls when a screen is drawn again", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: !query.includes("reduce"), media: query }));
    renderPage(t, { title: { text: "Ritten" } });
    celebrate();
    const shower = document.querySelector(".confetti");

    renderPage(t, { title: { text: "Ritten" }, content: [text("12 ritten")] });

    expect(shower?.isConnected).toBe(true);
    expect(document.querySelectorAll(".confetti")).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  // The router puts the keyboard on the content of a new screen. A screen
  // that loads draws itself again once its data is there: the keyboard stays
  // on the content, instead of falling back to the start of the page.
  it("keeps the keyboard on the content when a screen is drawn again", () => {
    renderPage(t, { title: { text: "Ritten" }, content: [text("Laden…")] });
    document.getElementById("main")?.focus();

    renderPage(t, { title: { text: "Ritten" }, content: [text("12 ritten")] });

    expect(document.activeElement?.id).toBe("main");
    expect(document.activeElement?.textContent).toContain("12 ritten");
  });

  it("leaves the keyboard where it was when it was not on the content", () => {
    renderPage(t, { title: { text: "Ritten" } });
    document.getElementById("main")?.blur();
    renderPage(t, { title: { text: "Ritten" }, content: [text("12 ritten")] });

    expect(document.activeElement).toBe(document.body);
  });

  const { t } = createTranslator("nl");
  const zones = () => [...(document.querySelector("main")?.children ?? [])].map((zone) => zone.className);

  // The header has the name and one menu (wish (b) of 2026-12-30): sign-in
  // or sign-out and the theme together, behind one button that fits the
  // header of a narrow phone, also with text at 200 % (M3 of the UI review
  // of 3.9a: Systeem fell off the left of the header).
  const opener = () => document.querySelector<HTMLButtonElement>("header .menu__opener");
  const panel = () => document.getElementById(opener()?.getAttribute("aria-controls") ?? "");

  it("has a skip link, a header with the name and a menu, the content and the footnote", () => {
    renderPage(t, { title: { text: "Ritten" }, content: [text("Inhoud")] });

    const skip = document.querySelector("a");
    expect(skip?.getAttribute("href")).toBe("#main");
    // The name in the header leads back to the home page.
    expect(document.querySelector("header .brand")?.tagName).toBe("A");
    expect(document.querySelector("header .brand")?.getAttribute("href")).toBe("/");
    expect(document.querySelector("header .brand")?.textContent).toBe("Turfer");
    // One button in the header: the menu, with the icon of the theme.
    expect([...document.querySelectorAll("header button")].filter((each) => !panel()?.contains(each))).toEqual([opener()]);
    expect(opener()?.textContent).toBe("Menu");
    expect(opener()?.querySelector(".theme-icon--system")).not.toBeNull();
    expect(panel()?.hidden).toBe(true);
    // The theme as four choices in Turfer's own style, each with its icon and
    // its whole name, not a list the browser draws.
    expect(document.querySelector("header select")).toBeNull();
    expect(panel()?.querySelector("legend")?.textContent).toBe("Thema");
    const themeLabels = [...document.querySelectorAll<HTMLInputElement>("header input[type=radio]")].map((radio) => radio.labels?.[0]);
    expect(themeLabels.map((label) => label?.textContent)).toEqual(["Systeem", "Licht", "Donker", "Donker (OLED)"]);
    expect(themeLabels.map((label) => label?.querySelector("svg")?.getAttribute("class"))).toEqual(
      ["system", "light", "dark", "oled"].map((choice) => `theme-icon theme-icon--${choice}`),
    );
    expect(document.querySelector("main")?.id).toBe("main");
    expect(document.querySelector("main .page-content")?.textContent).toBe("Inhoud");
    expect(document.querySelector("footer")?.textContent).toBe("© 2026 Turfer");
  });

  // The account may name its theme after the page was drawn: the header
  // then shows that one as chosen, without a pick of the visitor, and its
  // icon on the menu.
  it("shows another theme as chosen when the account names it later", () => {
    renderPage(t, { title: { text: "Ritten" } });
    showThemeChoice("oled");

    expect(document.querySelector<HTMLInputElement>("header input[value=oled]")?.checked).toBe(true);
    expect(document.querySelector<HTMLInputElement>("header input[value=system]")?.checked).toBe(false);
    expect(opener()?.querySelector(".theme-icon--oled")).not.toBeNull();
    expect(opener()?.querySelector(".theme-icon--system")).toBeNull();
  });

  it("changes the theme when the visitor picks one, shows its icon on the menu and closes it", () => {
    renderPage(t, { title: { text: "Ritten" } });
    opener()?.click();
    expect(panel()?.hidden).toBe(false);
    document.querySelector<HTMLInputElement>("header input[value=light]")?.click();

    expect(document.documentElement.dataset["theme"]).toBe("light");
    expect(localStorage.getItem("turfer.theme")).toBe("light");
    expect(opener()?.querySelector(".theme-icon--light")).not.toBeNull();
    expect(panel()?.hidden).toBe(true);
    expect(document.activeElement).toBe(opener());
  });

  it("offers Dark (OLED), a black theme, as a choice like the others", () => {
    renderPage(t, { title: { text: "Ritten" } });
    document.querySelector<HTMLInputElement>("header input[value=oled]")?.click();

    expect(document.documentElement.dataset["theme"]).toBe("oled");
    expect(localStorage.getItem("turfer.theme")).toBe("oled");
  });

  it("puts back, the title, the content and the main action in that order", () => {
    renderPage(t, {
      title: { text: "Nieuwe rit", label: "Ritten" },
      content: [text("Inhoud")],
      back: "/app/rides",
      mainAction: { label: "Rit bewaren", onClick: vi.fn() },
    });

    expect(zones()).toEqual(["page-back", "title-block", "page-content", "page-action"]);
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    expect(document.querySelector("h1")?.textContent).toBe("Nieuwe rit");
  });

  // Something for fewer visitors than the main action is for, such as
  // registering on sign-in: under that action, never above it.
  it("puts what a screen has for fewer visitors under the main action, with the button that opens it beside that action", () => {
    const opener = button({ label: "Nog geen account?", kind: "text" });
    renderPage(t, {
      title: { text: "Turfer" },
      content: [text("Inhoud")],
      mainAction: { label: "Aanmelden met Google", onClick: vi.fn(), beside: opener },
      below: [text("Registreren"), null],
    });

    expect(zones()).toEqual(["title-block", "page-content", "page-action", "page-below"]);
    expect([...document.querySelectorAll(".page-action .button-row > *")].map((each) => each.textContent)).toEqual(["Aanmelden met Google", "Nog geen account?"]);
    expect(document.querySelector(".page-below")?.textContent).toBe("Registreren");
  });

  it("leaves out the zones a screen does not use, and offers no sign-out where none is given", () => {
    renderPage(t, { title: { text: "Turfer", display: true } });

    expect(zones()).toEqual(["title-block"]);
    expect([...(panel()?.children ?? [])].map((part) => part.firstElementChild?.tagName)).toEqual(["FIELDSET"]);
  });

  // A real link, so that it works as every link does: opened in a new tab,
  // copied, or read out by a screen reader as a link.
  it("offers back as a link that looks like a text button, always under the header", () => {
    renderPage(t, { title: { text: "Nieuwe rit" }, back: "/app/rides" });
    const control = document.querySelector<HTMLAnchorElement>("main > .page-back a");

    expect(control?.textContent).toBe("Terug");
    expect(control?.getAttribute("href")).toBe("/app/rides");
    expect(control?.className).toBe("button button--text button--compact");
    expect(document.querySelector("main > .page-back button")).toBeNull();
  });

  it("can have a link to another page as its main action", () => {
    renderPage(t, { title: { text: "Niet gevonden" }, mainAction: { label: "Naar de startpagina", href: "/" } });
    const primary = [...document.querySelectorAll(".button--primary")];

    expect(primary).toHaveLength(1);
    expect(primary[0]?.tagName).toBe("A");
    expect(primary[0]?.getAttribute("href")).toBe("/");
    expect(primary[0]?.parentElement?.parentElement?.className).toBe("page-action");
  });

  // A form keeps with the main action of the page, with the way out beside
  // it: the ride form and the route maker alike (Beslissingen 2026-12-30).
  it("puts Annuleren beside the main action of a form, as a link back", () => {
    const form = document.createElement("form");
    const save = button({ label: "Rit bewaren", type: "submit" });
    const shown = renderPage(t, { title: { text: "Nieuwe rit" }, content: [form], mainAction: { button: save, cancel: { label: "Annuleren", href: "/app/rides" } } });
    const row = [...document.querySelectorAll(".page-action .button-row > *")];

    expect(shown).toBe(save);
    expect(row.map((each) => [each.tagName, each.textContent])).toEqual([
      ["BUTTON", "Rit bewaren"],
      ["A", "Annuleren"],
    ]);
    expect(row[1]?.getAttribute("href")).toBe("/app/rides");

    document.body.replaceChildren();
    renderPage(t, { title: { text: "Nieuwe route" }, mainAction: { label: "Route bewaren", onClick: vi.fn(), cancel: { label: "Annuleren", href: "/app/routes" } } });
    expect([...document.querySelectorAll(".page-action .button-row > *")].map((each) => each.textContent)).toEqual(["Route bewaren", "Annuleren"]);
  });

  it("has one main action, the only primary button, and hands it over to switch it off while it works", () => {
    const onClick = vi.fn();
    renderPage(t, { title: { text: "Turfer" }, mainAction: { label: "Aanmelden met Google", onClick } });
    const primary = [...document.querySelectorAll<HTMLButtonElement>(".button--primary")];
    primary[0]?.click();

    expect(primary).toHaveLength(1);
    expect(primary[0]?.parentElement?.parentElement?.className).toBe("page-action");
    expect(onClick).toHaveBeenCalledWith(primary[0]);
  });

  // Sign-out is a row in the style of the themes, with a door and an arrow
  // before its word (A5 of the menu review of 3.9a: it was small underlined
  // text above rows of another size).
  it("offers sign out first in the menu, only when signed in, as a row like the themes", () => {
    const signOut = vi.fn();
    renderPage(t, { title: { text: "Ritten" }, signOut });
    const control = panel()?.firstElementChild?.firstElementChild;
    (control as HTMLButtonElement | null)?.click();

    expect(control?.tagName).toBe("BUTTON");
    expect(control?.className).toBe("menu__action");
    expect(control?.textContent).toBe("Afmelden");
    expect(control?.querySelector(".line-icon--sign-out")?.getAttribute("aria-hidden")).toBe("true");
    expect(signOut).toHaveBeenCalledWith(control);
  });

  // One step less to sign in (Beslissingen 2026-12-31): the way into the app
  // stands in the header, before the menu, never in it. A visitor gets a
  // link to sign in, which changes nothing of signing in itself.
  const account = () => document.querySelector<HTMLAnchorElement>("header .account-link");

  it("offers a visitor a link to sign in, in the header before the menu, and not in the menu", () => {
    renderPage(t, { title: { text: "Turfer", display: true }, account: "visitor" });

    expect(account()?.tagName).toBe("A");
    expect(account()?.textContent).toBe("Aanmelden");
    expect(account()?.getAttribute("href")).toBe("/app");
    expect(account()?.querySelector(".account-link__face:not(.account-link__face--room) svg")).toBeNull();
    // It keeps the room of "Mijn ritten" with its person, so it is as wide.
    expect(account()?.querySelector(".account-link__face--room")?.getAttribute("data-room")).toBe("Mijn ritten");
    expect(account()?.hasAttribute("aria-current")).toBe(false);
    // The name, then the way into the app, then the menu, at the far end.
    const end = document.querySelector("header .page-header__end");
    expect([...(document.querySelector("header")?.children ?? [])].map((part) => part.className)).toEqual(["brand", "page-header__end"]);
    expect([...(end?.children ?? [])]).toEqual([account(), document.querySelector("header .menu")]);
    expect(panel()?.querySelector("a")).toBeNull();
    expect([...(panel()?.children ?? [])].map((part) => part.firstElementChild?.tagName)).toEqual(["FIELDSET"]);
  });

  // No name until phase 4 brings one the Turfer chooses: a person before
  // "Mijn ritten", straight to the rides, without the stop at /app.
  it("offers a signed-in Turfer a link to the rides, with a person before its words", () => {
    window.history.replaceState(null, "", "/app/stats");
    renderPage(t, { title: { text: "Statistieken" }, account: "signedIn", signOut: vi.fn() });

    expect(account()?.textContent).toBe("Mijn ritten");
    expect(account()?.getAttribute("href")).toBe("/app/rides");
    // It keeps the room of the link to sign in, so it is as wide.
    expect(account()?.querySelector(".account-link__face--room")?.getAttribute("data-room")).toBe("Aanmelden");
    expect(account()?.querySelector(".line-icon--person")?.getAttribute("aria-hidden")).toBe("true");
    expect(account()?.hasAttribute("aria-current")).toBe(false);
    expect(panel()?.firstElementChild?.textContent).toBe("Afmelden");

    // On the rides themselves it says that they are on show.
    window.history.replaceState(null, "", "/app/rides");
    renderPage(t, { title: { text: "Ritten" }, account: "signedIn" });
    expect(account()?.getAttribute("aria-current")).toBe("page");
    window.history.replaceState(null, "", "/");
  });

  // While the page asks who is there, and on sign-in, only the place of the
  // way in is kept: the header stands as on every other screen, also where
  // it wraps on the narrowest phone, but nothing in it can be reached or
  // heard.
  it("keeps only the place of the way into the app where asked", () => {
    renderPage(t, { title: { text: "Turfer", display: true }, account: "kept" });

    expect(account()?.classList.contains("account-link--kept")).toBe(true);
    expect(account()?.hasAttribute("inert")).toBe(true);
    expect(account()?.getAttribute("aria-hidden")).toBe("true");
  });

  // A page is drawn anew once it is known who is there, as the home page:
  // an open menu stays open, and the keyboard stays on the same control of
  // the header (CodeRabbit on #108: the menu closed under the keyboard).
  it("keeps an open menu open, and the keyboard on its control, when the page is drawn anew", () => {
    document.body.replaceChildren();
    renderPage(t, { title: { text: "Turfer", display: true }, account: "kept" });
    opener()?.click();
    document.querySelector<HTMLInputElement>("header input[value=dark]")?.focus();

    renderPage(t, { title: { text: "Turfer", display: true }, account: "signedIn", signOut: vi.fn() });

    expect(opener()?.getAttribute("aria-expanded")).toBe("true");
    expect(panel()?.hidden).toBe(false);
    expect(document.activeElement).toBe(document.querySelector("header input[value=dark]"));
    expect(document.activeElement?.isConnected).toBe(true);
  });

  // The panel scrolls in itself, and drawn anew it starts at its top, with
  // sign-out now above the themes: the choice the keyboard is put back on
  // is scrolled into the panel, without scrolling the page (CodeRabbit on
  // #108: Dark (OLED) stood mostly out of sight on an iPhone SE sideways).
  it("shows the choice the keyboard is put back on inside the panel, without scrolling the page", () => {
    document.body.replaceChildren();
    renderPage(t, { title: { text: "Turfer", display: true }, account: "kept" });
    opener()?.click();
    document.querySelector<HTMLInputElement>("header input[value=oled]")?.focus();
    const rect = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 200, width: 200, height, x: 0, y: top, toJSON: () => ({}) });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("menu__panel")) return rect(56, 252);
      if (this instanceof HTMLLabelElement && (this.control as HTMLInputElement | null)?.value === "oled") return rect(56 + 242, 44);
      return rect(0, 0);
    });
    // The panel shows 248 px inside a border of 2 px.
    const panelOnly = (value: number) =>
      function (this: HTMLElement) {
        return this.classList.contains("menu__panel") ? value : 0;
      };
    vi.spyOn(HTMLElement.prototype, "clientTop", "get").mockImplementation(panelOnly(2));
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(panelOnly(248));
    const page = vi.spyOn(window, "scrollTo");

    renderPage(t, { title: { text: "Turfer", display: true }, account: "signedIn", signOut: vi.fn() });
    vi.restoreAllMocks();

    expect(document.activeElement).toBe(document.querySelector("header input[value=oled]"));
    // From 242 to 286 px, where the panel shows up to 250 px: it scrolls 36 px.
    expect(panel()?.scrollTop).toBe(36);
    expect(page).not.toHaveBeenCalled();
  });

  it.each([
    ["the button of the menu", ".menu__opener"],
    ["the way into the app", ".account-link"],
    ["the name", ".brand"],
  ])("keeps the keyboard on %s when the page is drawn anew, with the menu closed", (_name, selector) => {
    document.body.replaceChildren();
    renderPage(t, { title: { text: "Ritten" }, account: "signedIn", signOut: vi.fn() });
    document.querySelector<HTMLElement>(`header ${selector}`)?.focus();

    renderPage(t, { title: { text: "Ritten" }, account: "signedIn", signOut: vi.fn() });

    expect(document.activeElement).toBe(document.querySelector(`header ${selector}`));
    expect(opener()?.getAttribute("aria-expanded")).toBe("false");
  });

  it("leaves the way into the app out where none is given", () => {
    renderPage(t, { title: { text: "Turfer", display: true }, centred: true });

    expect(account()).toBeNull();
    expect([...(document.querySelector("header .page-header__end")?.children ?? [])]).toEqual([document.querySelector("header .menu")]);
  });

  // A short screen, such as sign-in, sits in the middle; a list begins at the top.
  it("centres a short screen", () => {
    renderPage(t, { title: { text: "Turfer" }, centred: true });
    expect(document.querySelector("main")?.className).toBe("page-main page-main--centred");

    renderPage(t, { title: { text: "Ritten" } });
    expect(document.querySelector("main")?.className).toBe("page-main");
  });

  // While Turfer asks who is signed in, nothing says yet which screen comes:
  // the page waits with the header and the footnote in their places, and no
  // title of its own.
  it("waits without a title", () => {
    renderPage(t, { content: [loadingState("Laden…")], centred: true });

    expect(document.querySelector("h1")).toBeNull();
    expect(document.querySelector("main [role=status]")?.textContent).toBe("Laden…");
    expect(document.querySelector("header .menu__opener")).not.toBeNull();
    expect(document.querySelector("footer")?.textContent).toBe("© 2026 Turfer");
  });

  // What follows a wait comes in gently, instead of jumping onto the screen.
  // A screen that is drawn again, as after a ride was wiped, stays put.
  it("lets the content come in gently after a wait, and only then", () => {
    document.body.replaceChildren();
    renderPage(t, { title: { text: "Ritten" }, content: [loadingState("Ritten laden…")] });
    expect(document.querySelector("main")?.classList.contains("page-main--appear")).toBe(false);

    renderPage(t, { title: { text: "Ritten" }, content: [text("12 ritten")] });
    expect(document.querySelector("main")?.className).toBe("page-main page-main--appear");

    renderPage(t, { title: { text: "Ritten" }, content: [text("11 ritten")] });
    expect(document.querySelector("main")?.className).toBe("page-main");
  });
});

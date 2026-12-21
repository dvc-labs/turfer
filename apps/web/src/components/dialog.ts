// A window over the page: a question before something that is hard to undo,
// or a message that needs reading. A modal <dialog> keeps the focus inside
// and closes with Escape; the safe choice has the focus first. Never alert()
// or confirm(): they cannot be styled or translated.
import { el, uniqueId } from "../dom.ts";
import { button, buttonRow } from "./button.ts";

// Shows a dialog with a title, a text and its buttons. The first button that
// is not the main action has the focus; Escape gives the answer of `escape`.
function ask<A>(title: string, text: string, choices: { button: HTMLButtonElement; answer: A }[], escape: A, focus: HTMLButtonElement) {
  return new Promise<A>((resolve) => {
    const titleId = uniqueId("dialog-title");
    const dialog = el("dialog", { class: "dialog", attrs: { "aria-labelledby": titleId } });
    const finish = (answer: A) => {
      dialog.close();
      dialog.remove();
      resolve(answer);
    };
    for (const choice of choices) choice.button.addEventListener("click", () => finish(choice.answer));
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(escape);
    });
    dialog.append(el("h2", { attrs: { id: titleId } }, title), el("p", {}, text), buttonRow(...choices.map((choice) => choice.button)));
    document.body.append(dialog);
    dialog.showModal();
    focus.focus();
  });
}

export interface ConfirmOptions {
  title: string;
  text: string;
  confirm: string;
  cancel: string;
}

// The answer comes first and the way out after it, as on every screen.
export function confirmDialog({ title, text, confirm, cancel }: ConfirmOptions): Promise<boolean> {
  const yes = button({ label: confirm, kind: "danger" });
  const no = button({ label: cancel, kind: "secondary" });
  return ask(
    title,
    text,
    [
      { button: yes, answer: true },
      { button: no, answer: false },
    ],
    false,
    no,
  );
}

export interface MessageOptions {
  title: string;
  text: string;
  close: string;
}

// A friendly message with one button, such as why a ride cannot be kept.
export function messageDialog({ title, text, close }: MessageOptions): Promise<void> {
  const understood = button({ label: close });
  return ask(title, text, [{ button: understood, answer: undefined }], undefined, understood);
}

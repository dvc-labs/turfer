// A question before something that is hard to undo. A modal <dialog> keeps the
// focus inside and closes with Escape; the safe choice has the focus first.
// Never alert() or confirm(): they cannot be styled or translated.
import { el, uniqueId } from "../dom.ts";
import { button } from "./button.ts";

export interface ConfirmOptions {
  title: string;
  text: string;
  confirm: string;
  cancel: string;
}

export function confirmDialog({ title, text, confirm, cancel }: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const titleId = uniqueId("dialog-title");
    const dialog = el("dialog", { class: "dialog", attrs: { "aria-labelledby": titleId } });

    const finish = (answer: boolean) => {
      dialog.close();
      dialog.remove();
      resolve(answer);
    };
    const no = button({ label: cancel, kind: "secondary", onClick: () => finish(false) });
    const yes = button({ label: confirm, kind: "danger", onClick: () => finish(true) });
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(false);
    });

    dialog.append(el("h2", { attrs: { id: titleId } }, title), el("p", {}, text), el("div", { class: "dialog__actions" }, no, yes));
    document.body.append(dialog);
    dialog.showModal();
    no.focus();
  });
}

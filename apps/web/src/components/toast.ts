// A short message that goes away by itself, as in the prototype: "Rit
// bewaard", "Je bent afgemeld.". A flat block at the bottom of the screen,
// one at a time. A failure that needs reading stays in the page as a notice.
import { el } from "../dom.ts";

export interface ToastOptions {
  text: string;
  // At most one action, such as undo. The message then stays a little longer.
  action?: { label: string; onClick: () => void };
}

const shownMs = 2_600;
const withActionMs = 6_000;

let timer: ReturnType<typeof setTimeout> | undefined;

export function showToast({ text, action }: ToastOptions): HTMLElement {
  clearTimeout(timer);
  document.querySelector(".toast")?.remove();

  const hide = () => {
    toast.classList.remove("toast--shown");
  };
  const undo = action
    ? el(
        "button",
        {
          class: "toast__action",
          attrs: { type: "button" },
          on: {
            click: () => {
              hide();
              action.onClick();
            },
          },
        },
        action.label,
      )
    : null;
  const toast = el("div", { class: "toast", attrs: { role: "status", "aria-live": "polite" } }, el("span", {}, text), undo);
  document.body.append(toast);
  toast.classList.add("toast--shown");
  timer = setTimeout(hide, action ? withActionMs : shownMs);
  return toast;
}

// What opens under a control: the list of a field, or the month grid of a
// date. It closes with Escape, when the focus goes elsewhere and on a tap
// beside it, and says on its opener whether it is open. Drawn by Turfer,
// never by the browser.
export interface PopupOptions {
  // The block that holds the opener and the panel.
  root: HTMLElement;
  panel: HTMLElement;
  // Says whether the panel is open, and gets the focus back on Escape.
  opener: HTMLElement;
  // Gets the focus back instead of the opener, such as the field of a list.
  focusBack?: HTMLElement;
  // After the panel closed, however that happened.
  onClose?: () => void;
}

export interface Popup {
  isOpen: () => boolean;
  open: () => void;
  close: (options?: { focus?: boolean }) => void;
}

export function popup({ root, panel, opener, focusBack = opener, onClose }: PopupOptions): Popup {
  panel.classList.add("popup");
  panel.hidden = true;
  opener.setAttribute("aria-expanded", "false");

  // A tap beside it, or the keyboard that lands elsewhere in the page. The
  // keyboard can leave the page itself, as with Tab past the last thing on
  // it: the browser then names nowhere to go, and the panel stayed open, out
  // of reach of Escape, once the keyboard came back (A1 of the menu review of
  // 3.9a).
  const outside = (event: Event) => {
    if (event.target instanceof Node && !root.contains(event.target)) close();
  };
  const isOpen = () => !panel.hidden;
  function open() {
    panel.hidden = false;
    opener.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
  }
  function close({ focus = false }: { focus?: boolean } = {}) {
    if (!isOpen()) return;
    panel.hidden = true;
    opener.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside);
    document.removeEventListener("focusin", outside);
    onClose?.();
    if (focus) focusBack.focus();
  }

  root.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !isOpen()) return;
    // Only the panel closes, not the dialog it may stand in.
    event.preventDefault();
    event.stopPropagation();
    close({ focus: true });
  });
  // A press with the mouse or a finger moves the focus to whatever around it
  // can hold it, such as the main part of the page, before the click arrives:
  // the panel would close under the finger. So a press inside keeps the
  // focus where it is; only a text field still takes it.
  root.addEventListener("mousedown", (event) => {
    if (!(event.target instanceof HTMLInputElement && event.target.type === "text")) event.preventDefault();
  });
  // Safari gives a button no focus on a click, so a click inside reports no
  // next element: only a real move elsewhere closes the panel.
  root.addEventListener("focusout", (event) => {
    if (event.relatedTarget instanceof Node && !root.contains(event.relatedTarget)) close();
  });

  return { isOpen, open, close };
}

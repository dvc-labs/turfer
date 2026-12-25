// A button that picks a file, such as an export to import. A real input of
// type file, hidden to the eye, under a label in the style of a secondary
// button: the keyboard and a screen reader work as for any file field, and
// no browser draws its own control on the screen.
import { el, uniqueId } from "../dom.ts";

export interface FileButtonOptions {
  label: string;
  name: string;
  // Which files the browser offers first, such as ".json,application/json".
  accept?: string;
  onPick: (file: File) => void;
}

export function fileButton({ label, name, accept, onPick }: FileButtonOptions): HTMLSpanElement {
  const id = uniqueId(name);
  const input = el("input", {
    class: "visually-hidden",
    attrs: { type: "file", id, name, ...(accept ? { accept } : {}) },
    on: {
      change: () => {
        const file = input.files?.[0];
        // Emptied, so that the same file can be picked again after a refusal.
        input.value = "";
        if (file) onPick(file);
      },
    },
  });
  return el("span", { class: "file-button" }, input, el("label", { class: "button button--secondary", attrs: { for: id } }, label));
}

// Off while the screen works with a file, such as during an import: no other
// file can come in between. As setBusy does for a button.
export function setFileBusy(block: HTMLSpanElement, busy: boolean): void {
  const input = block.querySelector("input");
  if (input) input.disabled = busy;
  if (busy) block.setAttribute("aria-busy", "true");
  else block.removeAttribute("aria-busy");
}

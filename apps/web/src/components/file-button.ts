// A button that picks a file, such as an export to import. A real input of
// type file, hidden to the eye, under a label in the style of a button: the
// keyboard and a screen reader work as for any file field, and no browser
// draws its own control on the screen.
import { el, uniqueId } from "../dom.ts";

export interface FileButtonOptions {
  label: string;
  name: string;
  // Which files the browser offers first, such as ".json,application/json".
  accept?: string;
  kind?: "primary" | "secondary";
  onPick: (file: File) => void;
}

export function fileButton({ label, name, accept, kind = "secondary", onPick }: FileButtonOptions): HTMLSpanElement {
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
  return el("span", { class: "file-button" }, input, el("label", { class: `button button--${kind}`, attrs: { for: id } }, label));
}

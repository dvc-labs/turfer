// Hands the visitor a file to keep, such as an export: the browser saves it
// where it saves its downloads. Draws nothing that stays on the screen.
import { el } from "../dom.ts";

export interface SaveFileOptions {
  name: string;
  text: string;
  type?: string;
}

export function saveFile({ name, text, type = "application/json" }: SaveFileOptions): void {
  const address = URL.createObjectURL(new Blob([text], { type }));
  const link = el("a", { attrs: { href: address, download: name } });
  document.body.append(link);
  link.click();
  link.remove();
  // Let go of the file once the browser has it.
  setTimeout(() => URL.revokeObjectURL(address), 1000);
}

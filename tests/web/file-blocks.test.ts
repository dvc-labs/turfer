// @vitest-environment happy-dom
// The blocks for files: a button that picks one, and handing the visitor a
// file to keep. The button is a real input of type file under a label in
// the style of a button, so the keyboard and a screen reader work as for
// any file field, and no browser draws its own control.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { button, buttonRow } from "../../apps/web/src/components/button.ts";
import { fileButton } from "../../apps/web/src/components/file-button.ts";
import { saveFile } from "../../apps/web/src/components/save-file.ts";

beforeEach(() => document.body.replaceChildren());
afterEach(() => vi.restoreAllMocks());

const pick = (input: HTMLInputElement, file: File | null) => {
  Object.defineProperty(input, "files", { value: file ? [file] : [], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
};

describe("file button", () => {
  it("is a file field under a label that looks like a button, and hands over the file picked", () => {
    const picked: File[] = [];
    const block = fileButton({ label: "Kies een bestand", name: "import", accept: ".json,application/json", onPick: (file) => picked.push(file) });
    document.body.append(block);
    const input = block.querySelector("input")!;
    const label = block.querySelector("label")!;

    expect(input.type).toBe("file");
    expect(input.accept).toBe(".json,application/json");
    expect(input.classList.contains("visually-hidden")).toBe(true);
    expect(label.htmlFor).toBe(input.id);
    expect(label.textContent).toBe("Kies een bestand");
    expect(label.className).toBe("button button--secondary");

    const file = new File(['{"format":"turfer"}'], "turfer-export.json", { type: "application/json" });
    pick(input, file);
    expect(picked).toEqual([file]);
  });

  it("hands over nothing when the visitor picks nothing, and takes the same file again", () => {
    const picked: File[] = [];
    const block = fileButton({ label: "Kies een bestand", name: "import", onPick: (file) => picked.push(file) });
    const input = block.querySelector("input")!;
    const file = new File(["{}"], "export.json");

    // As in a browser: the field holds the name of the file it was given.
    let value = "";
    Object.defineProperty(input, "value", { get: () => value, set: (next: string) => (value = next), configurable: true });

    pick(input, null);
    value = "C:\\fakepath\\export.json";
    pick(input, file);
    // Emptied, so that picking the same file again is a change again.
    expect(value).toBe("");
    pick(input, file);
    expect(picked).toEqual([file, file]);
  });

  it("can be the main action of a screen, first in its row of buttons", () => {
    const block = fileButton({ label: "Kies een bestand", name: "import", kind: "primary", onPick: () => undefined });
    const other = button({ label: "Annuleren", kind: "secondary" });

    expect(block.querySelector("label")!.className).toBe("button button--primary");
    expect([...buttonRow(other, block).children]).toEqual([block, other]);
    expect(() => buttonRow(block, button({ label: "Bewaren" }))).toThrow("one main action");
  });
});

describe("saving a file", () => {
  it("hands the visitor the text as a file with its name, and lets the address go again", () => {
    vi.useFakeTimers();
    const made = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:invented");
    const gone = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const clicked: HTMLAnchorElement[] = [];
    document.addEventListener("click", (event) => {
      if (event.target instanceof HTMLAnchorElement) {
        event.preventDefault();
        clicked.push(event.target);
      }
    });

    saveFile({ name: "turfer-export-2026-12-24.json", text: '{"format":"turfer"}' });

    expect(made).toHaveBeenCalledOnce();
    const blob = made.mock.calls[0]![0] as Blob;
    expect(blob.type).toBe("application/json");
    expect(clicked.map((link) => [link.getAttribute("href"), link.download])).toEqual([["blob:invented", "turfer-export-2026-12-24.json"]]);
    // Nothing stays on the page.
    expect(document.querySelector("a")).toBeNull();
    vi.runAllTimers();
    expect(gone).toHaveBeenCalledWith("blob:invented");
    vi.useRealTimers();
  });
});

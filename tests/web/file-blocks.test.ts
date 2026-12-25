// @vitest-environment happy-dom
// The blocks for files: a button that picks one, and handing the visitor a
// file to keep. The button is a real input of type file under a label in
// the style of a button, so the keyboard and a screen reader work as for
// any file field, and no browser draws its own control.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { button, buttonRow, setKind } from "../../apps/web/src/components/button.ts";
import { choiceGroup } from "../../apps/web/src/components/choice-group.ts";
import { renderPage } from "../../apps/web/src/components/page.ts";
import { fileButton, setFileBusy } from "../../apps/web/src/components/file-button.ts";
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

  it("stands in a row of buttons, after the main action", () => {
    const block = fileButton({ label: "Kies een bestand", name: "import", onPick: () => undefined });
    const main = button({ label: "Importeren" });

    expect([...buttonRow(block, main).children]).toEqual([main, block]);
  });

  it("can be off while the screen works, and takes no file then", () => {
    const picked: File[] = [];
    const block = fileButton({ label: "Kies een bestand", name: "import", onPick: (file) => picked.push(file) });
    const input = block.querySelector("input")!;

    setFileBusy(block, true);
    expect(input.disabled).toBe(true);
    expect(block.getAttribute("aria-busy")).toBe("true");
    setFileBusy(block, false);
    expect(input.disabled).toBe(false);
    expect(block.hasAttribute("aria-busy")).toBe(false);
    pick(input, new File(["{}"], "export.json"));
    expect(picked).toHaveLength(1);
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

// A choice that cannot be undone, such as a ride of a file that takes the
// place of one's own: red once chosen, and the main action red with it.
describe("a choice with consequences", () => {
  it("shows an option in red when it is chosen, and the others as ever", () => {
    const group = choiceGroup({
      legend: "Welke rit wil je behouden?",
      name: "keep",
      options: [
        { value: "mine", label: "Jouw rit" },
        { value: "file", label: "Uit het bestand", tone: "danger" },
      ],
      value: "mine",
      onChange: () => undefined,
    });
    const options = [...group.querySelectorAll(".choice-group__option")];

    expect(options.map((option) => option.className)).toEqual(["choice-group__option", "choice-group__option choice-group__option--danger"]);
  });

  it("turns a button red and back, and the main action of a page with it", () => {
    const save = button({ label: "Importeren" });

    setKind(save, "danger");
    expect(save.className).toBe("button button--danger");
    setKind(save, "primary");
    expect(save.className).toBe("button button--primary");

    const t = ((key: string) => key) as never;
    const main = renderPage(t, { title: { text: "Export en import" }, mainAction: { label: "Importeren", onClick: () => undefined } });
    expect(main?.textContent).toBe("Importeren");
    expect(document.querySelector(".page-action .button")).toBe(main);
  });

  it("keeps the keyboard where it was when a page is drawn again around the same content", () => {
    const t = ((key: string) => key) as never;
    const field = fileButton({ label: "Kies een bestand", name: "import", onPick: () => undefined });
    renderPage(t, { title: { text: "Export en import" }, content: [field] });
    field.querySelector("input")!.focus();

    renderPage(t, { title: { text: "Export en import" }, content: [field], mainAction: { label: "Importeren", onClick: () => undefined } });
    expect(document.activeElement).toBe(field.querySelector("input"));
  });
});

// Every shared block has a test of its own and stands on the catalogue, so a
// new block cannot come in unseen: the catalogue is where each UI step
// starts, and a block that is not there gets built twice.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const components = new URL("../../apps/web/src/components/", import.meta.url);
// The tests of the web app, and those of core that check a block against
// the shared lists, such as the letters on each colour of a line.
const testFolders = [new URL("./", import.meta.url), new URL("../core/", import.meta.url)];
// Without comments: a name in a comment is no use of it.
const read = (file: URL) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");

// What a block file gives the rest of the app, function by function.
const blocks = readdirSync(components)
  .filter((name) => name.endsWith(".ts"))
  .flatMap((file) =>
    [...read(new URL(file, components)).matchAll(/^export\s+(?:async\s+)?(?:function\s+(\w+)|const\s+(\w+)\s*=)/gm)].map(
      ([, fn, constant]) => ({ file, name: fn ?? constant ?? "" }),
    ),
  );
const named = (code: string, name: string) => new RegExp(`\\b${name}\\b`).test(code);

const tests = testFolders
  .flatMap((folder) =>
    readdirSync(folder)
      .filter((name) => name.endsWith(".test.ts") && name !== "catalogue.test.ts")
      .map((name) => read(new URL(name, folder))),
  )
  .join("\n");
// Without its imports: a block that is imported but never drawn is not on
// the catalogue.
const catalogue = read(new URL("../../apps/web/gallery/gallery.ts", import.meta.url)).replace(/^import[^;]*;$/gm, "");
const called = (code: string, name: string) => new RegExp(`\\b${name}\\(`).test(code);

// Shown on the catalogue inside another block: that block is there, and
// uses it.
const shownThrough: Record<string, string> = {
  titleBlock: "renderPage",
  sectionHeader: "card",
  progressBar: "tile",
  popup: "select",
  closeButton: "showToast",
  // The lines of every icon: the icons of the themes are drawn with it.
  drawn: "themeIcon",
};
// Draws nothing of its own: it reads, sets or keeps something for a block
// that the catalogue shows.
const drawsNothing = new Set([
  "parseClockTime",
  "typingClockTime",
  "parseDay",
  "parseDelay",
  "showDelay",
  "parseKilometres",
  "parseMinutes",
  "showKilometres",
  "setChoice",
  "setHint",
  "paintLine",
  // Gives a badge on show the colour just picked; the catalogue shows it
  // through setChoiceColour on the quick choice of the ride form.
  "setLineColour",
  "lettersOn",
  "themeColours",
  "region",
  "clearToast",
  // Says whether a message is on show, for a list that counts its wipes.
  "toastShown",
  "showThemeChoice",
  "isAppPath",
  "createRouter",
  // Lets one of a few buttons start at a time; what it shows is setBusy.
  "oneAtATime",
  // Says where Back goes; renderPage asks it for its zone Back.
  "wayBack",
  // Says whether an address is one of this site that a link can take.
  "isOwnAddress",
  // Gives the own place a link that goes back was made with.
  "ownPlaceOf",
  // Hands the browser a file to save; nothing stays on the screen.
  "saveFile",
  // Keeps the keyboard on a control of a list that is drawn anew.
  "keepingFocus",
  // Names the controls of a block by their key, address or words, for
  // keepingFocus.
  "controlsIn",
  // Says which goal of a progress list is open, before it is drawn anew.
  "openGoal",
  // Keeps what a screen says on its way to the next one in the tab, just
  // before the page loads anew, and says it once after the load with
  // showToast.
  "keepWhatIsSaid",
  "takeWhatWasKept",
  "sayKept",
  // Keeps the keyboard on the control that was used, or the other way; the
  // pager and the stops of the route maker use it.
  "focusStays",
  // Holds where the control the keyboard is on stands, for keepingFocus.
  "heldAt",
  // Holds the heading the keyboard landed on by its card, for keepingFocus.
  "heldHeading",
  // Gives the kind of message of an outcome, for a form and a message.
  "kindOf",
]);

describe("the shared blocks", () => {
  it("are found", () => {
    expect(blocks.length).toBeGreaterThan(40);
    expect(blocks.map((block) => block.name)).toContain("button");
  });

  it.each(blocks.map((block) => [block.name, block.file]))("have a test of their own: %s from %s", (name) => {
    expect(named(tests, name), `${name} is named in no test under tests/web or tests/core`).toBe(true);
  });

  it.each(blocks.map((block) => [block.name, block.file]))("stand on the catalogue: %s from %s", (name) => {
    if (drawsNothing.has(name)) return;
    const via = shownThrough[name];
    if (via) {
      const host = blocks.find((block) => block.name === via);
      expect(host, `${via} is a block`).toBeDefined();
      expect(called(catalogue, via), `${via} stands on the catalogue`).toBe(true);
      expect(named(read(new URL(host?.file ?? "", components)), name), `${via} uses ${name}`).toBe(true);
      return;
    }
    expect(called(catalogue, name), `${name} is not on the catalogue (apps/web/gallery/gallery.ts)`).toBe(true);
  });

  // A name on a list of exceptions that is no block anymore would let a new
  // block of that name through unseen.
  it("name only blocks that exist among their exceptions", () => {
    const names = new Set(blocks.map((block) => block.name));
    for (const name of [...drawsNothing, ...Object.keys(shownThrough)]) {
      expect(names.has(name), name).toBe(true);
    }
  });
});

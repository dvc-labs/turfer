// Every size comes from one scale, as every colour comes from tokens.css:
// space, corners, the height of a control, line widths, letter sizes and
// weights. A stylesheet that writes a size of its own fails here, so a screen
// cannot drift from the others.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const styles = new URL("../../apps/web/src/styles/", import.meta.url);
const files = readdirSync(styles).filter((name) => name.endsWith(".css"));
const read = (file: string) => readFileSync(new URL(file, styles), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

const scale = read("scale.css");
const sizes = new Map([...scale.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name = "", value = ""]) => [name, value.trim()]));
const pixels = (name: string) => Number(/^(\d+)px$/.exec(sizes.get(name) ?? "")?.[1]);

// A number with a unit: a length, a share, a time or an angle. Every unit
// of the screen, of a container and of a letter counts, as does a percentage.
const measure =
  /\d*\.?\d+((px|rem|em|ex|ch|cap|ic|lh|rlh|rex|rch|ric|rcap|vw|vh|vi|vb|vmin|vmax|dvw|dvh|dvi|dvb|dvmin|dvmax|svw|svh|svi|svb|svmin|svmax|lvw|lvh|lvi|lvb|lvmin|lvmax|cqw|cqh|cqi|cqb|cqmin|cqmax|pt|pc|cm|mm|in|q|ms|s|deg|rad|grad|turn)\b|%)/gi;
// A media query cannot read a variable, so its sizes stand here instead.
const mediaQueries = ["(max-height: 480px)", "(min-width: 560px)", "(prefers-reduced-motion: no-preference)"];
const media = /@media\s*([^{]+?)\s*\{/g;

describe("the scale of sizes", () => {
  it("has space in steps of 4 pixels, growing", () => {
    const steps = [1, 2, 3, 4, 5, 6, 7, 8].map((step) => pixels(`--space-${String(step)}`));

    expect(steps).toEqual([4, 8, 12, 16, 24, 32, 48, 64]);
  });

  it("has three corners and a round one", () => {
    expect(["small", "medium", "large"].map((size) => pixels(`--radius-${size}`))).toEqual([8, 12, 20]);
    expect(sizes.has("--radius-round")).toBe(true);
  });

  // A finger needs 44 pixels. A compact control is smaller to the eye, and
  // gets an invisible edge up to that size.
  it("makes a control as tall as in the prototype, and never too small to tap", () => {
    expect(pixels("--control")).toBe(48);
    expect(pixels("--control-compact")).toBe(36);
    expect(pixels("--touch")).toBe(44);
  });

  // In rem, so the letters follow the size a reader set in the browser.
  it("has letter sizes in rem, with 17 pixels for text", () => {
    const letters = ["xs", "s", "m", "l", "xl", "2xl"].map((size) => sizes.get(`--text-${size}`));

    expect(letters).toEqual(["0.75rem", "0.875rem", "1.0625rem", "1.25rem", "1.5rem", "2rem"]);
  });

  it("has two weights for text, one for titles and one for big figures", () => {
    expect(["regular", "strong", "title", "display"].map((weight) => sizes.get(`--weight-${weight}`))).toEqual([
      "400",
      "600",
      "700",
      "800",
    ]);
  });

  // A screen of the app uses a wide screen; a line of text stays as wide as
  // in the prototype, which reads well.
  it("uses the width of a wide screen, and keeps a line of text readable", () => {
    // 1600 px since wish (d): a wide screen gets more columns, not wider
    // blocks; a laptop of 1280 px shows what it did.
    expect(sizes.get("--page-width")).toBe("100rem");
    expect(sizes.get("--content-width")).toBe("45rem");
    expect(sizes.get("--column-width")).toBe("26rem");
    expect(sizes.get("--column-narrow")).toBe("22rem");
  });
});

describe("stylesheets", () => {
  const others = files.filter((name) => name !== "scale.css");

  it("take every size from the scale", () => {
    for (const file of others) {
      const found = read(file).replace(media, "").match(measure) ?? [];
      expect(found, file).toEqual([]);
    }
  });

  // The test above must catch each kind of unit, also those no stylesheet
  // uses yet.
  it.each(["100%", "50%", "-200%", "100dvw", "50svw", "10cqi", "2lh", "1.5turn", "3Q"])("count %s as a size of its own", (size) => {
    expect(`.probe { width: ${size}; }`.match(measure)).not.toBeNull();
  });

  it("know a whole and a half, for what fills its place or hides off it", () => {
    expect(sizes.get("--full")).toBe("100%");
    expect(sizes.get("--half")).toBe("50%");
  });

  it("know only the two breakpoints: a wide screen and a low one", () => {
    for (const file of files) {
      for (const [, query = ""] of read(file).matchAll(media)) {
        expect(mediaQueries, `${file}: ${query}`).toContain(query);
      }
    }
  });

  it("take letter sizes, weights, line heights, spacing of letters, layers and fading from the scale", () => {
    const property = /(?:^|[;{\s])(font-size|font-weight|line-height|letter-spacing|z-index|opacity)\s*:\s*([^;}]+)/g;
    // fonts.css names the weight of each file it loads.
    for (const file of others.filter((name) => name !== "fonts.css")) {
      for (const [, name = "", value = ""] of read(file).matchAll(property)) {
        expect(value.trim(), `${file}: ${name}`).toMatch(/^(var\(--[\w-]+\)|0|1|inherit|normal)$/);
      }
    }
  });

  it("name a letter type only through the scale", () => {
    for (const file of others.filter((name) => name !== "fonts.css")) {
      for (const [, value = ""] of read(file).matchAll(/font-family\s*:\s*([^;}]+)/g)) {
        expect(value.trim(), file).toMatch(/^var\(--font-(text|title|sign)\)$/);
      }
    }
  });

  it("use only variables that exist", () => {
    const defined = new Set(files.flatMap((file) => [...read(file).matchAll(/(--[\w-]+)\s*:/g)].map(([, name = ""]) => name)));
    // Set from code, on the element itself: the colour of a line, the room
    // under the button of the menu, and each stretch the bus drives.
    const fromCode = ["--line-colour", "--on-line-colour", "--progress", "--confetti-x", "--confetti-delay", "--confetti-drift", "--menu-room", "--hop-from-x", "--hop-from-y", "--hop-to-x", "--hop-to-y", "--hop-share"];
    for (const file of files) {
      for (const [, name = ""] of read(file).matchAll(/var\(\s*(--[\w-]+)/g)) {
        expect([...defined, ...fromCode], `${file}: ${name}`).toContain(name);
      }
    }
  });

  // Flat: solid blocks, the same shapes in every theme.
  it("draw no shadow, gradient or outline around letters", () => {
    for (const file of files) {
      expect(read(file), file).not.toMatch(/shadow|gradient|text-stroke|backdrop-filter/);
    }
  });

  it("draw no control of the browser's own", () => {
    const css = files.map(read).join("\n");

    // The date and the time are fields of Turfer's own, not the browser's.
    expect(css).not.toMatch(/type=["']?(date|time)/);
    expect(css).not.toMatch(/accent-color/);
  });
});

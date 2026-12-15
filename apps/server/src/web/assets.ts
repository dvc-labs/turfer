// The files the coming-soon page needs: the self-hosted fonts and one
// stylesheet. Each is served under a name with a hash of its content, so a
// browser may keep it for a year: a changed file gets a new name.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export interface Asset {
  body: Buffer;
  type: string;
}

export interface Assets {
  // By file name, as in /assets/<name>.
  files: Map<string, Asset>;
  stylesheet: string;
  // The one font the page preloads: the title, above the fold.
  preload: string;
}

const fontFolder = new URL("../../../web/src/assets/fonts/", import.meta.url);

// Barlow 400 to 700 for text and Barlow Condensed 600 to 800 for titles.
const fonts = [
  { family: "Barlow", weight: 400, file: "barlow-400" },
  { family: "Barlow", weight: 500, file: "barlow-500" },
  { family: "Barlow", weight: 600, file: "barlow-600" },
  { family: "Barlow", weight: 700, file: "barlow-700" },
  { family: "Barlow Condensed", weight: 600, file: "barlow-condensed-600" },
  { family: "Barlow Condensed", weight: 700, file: "barlow-condensed-700" },
  { family: "Barlow Condensed", weight: 800, file: "barlow-condensed-800" },
];
const titleFont = "barlow-condensed-700";

// The Latin subset, with the accents of Dutch, French, German and English.
const latin =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, " +
  "U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";

const hashed = (name: string, extension: string, body: Buffer) =>
  `${name}.${createHash("sha256").update(body).digest("hex").slice(0, 12)}.${extension}`;

// The dark colours of the design. The light theme and the theme switch come
// with the shared building blocks.
const colours = `:root {
  --background: #1e2224;
  --surface: #2a2f32;
  --text: #f7f7f9;
  --text-soft: #ced2d5;
  --accent: #ffd800;
}`;

const layout = `html {
  background: var(--background);
  color: var(--text);
}

body {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  margin: 0;
  padding: 24px;
  font-family: "Barlow", sans-serif;
  font-size: 17px;
  font-weight: 400;
  line-height: 1.5;
}

main {
  margin: auto;
  max-width: 40rem;
}

h1 {
  margin: 0;
  color: var(--accent);
  font-family: "Barlow Condensed", sans-serif;
  font-size: clamp(4rem, 18vw, 9rem);
  font-weight: 700;
  letter-spacing: 0.02em;
  line-height: 1;
  text-transform: uppercase;
}

.label {
  margin: 0 0 8px;
  color: var(--text-soft);
  font-family: "Barlow Condensed", sans-serif;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

footer {
  border-top: 1px solid var(--surface);
  color: var(--text-soft);
  font-size: 14px;
  padding-top: 16px;
  text-align: center;
}`;

export function loadAssets(): Assets {
  const files = new Map<string, Asset>();
  const faces: string[] = [];
  let preload = "";

  for (const font of fonts) {
    const body = readFileSync(new URL(`${font.file}.woff2`, fontFolder));
    const name = hashed(font.file, "woff2", body);
    files.set(name, { body, type: "font/woff2" });
    if (font.file === titleFont) {
      preload = `/assets/${name}`;
    }
    faces.push(`@font-face {
  font-family: "${font.family}";
  font-style: normal;
  font-weight: ${String(font.weight)};
  font-display: swap;
  src: url("/assets/${name}") format("woff2");
  unicode-range: ${latin};
}`);
  }

  const css = Buffer.from([colours, ...faces, layout].join("\n\n") + "\n");
  const stylesheet = hashed("coming-soon", "css", css);
  files.set(stylesheet, { body: css, type: "text/css; charset=utf-8" });

  return { files, stylesheet: `/assets/${stylesheet}`, preload };
}

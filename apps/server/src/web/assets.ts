// The web app as Vite built it in apps/web/dist: the page, and its files with
// a hash of their content in the name, so a browser may keep them for a year.
// Read once at the start; only names that are in the build are served.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";

export interface Asset {
  body: Buffer;
  type: string;
}

export interface WebApp {
  page: string;
  // By file name, as in /assets/<name>.
  files: Map<string, Asset>;
  // The hashes of the inline scripts in the page, for the Content Security
  // Policy: the script that sets the theme before the page is drawn.
  scriptHashes: string[];
}

const build = new URL("../../../web/dist/", import.meta.url);

const types: Record<string, string> = {
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  woff2: "font/woff2",
};

export function loadWebApp(folder: URL = build): WebApp {
  const index = new URL("index.html", folder);
  if (!existsSync(index)) {
    throw new Error("The web app is not built: run npm run build first.");
  }
  const page = readFileSync(index, "utf8");

  const files = new Map<string, Asset>();
  const assets = new URL("assets/", folder);
  for (const name of readdirSync(assets)) {
    const type = types[name.split(".").at(-1) ?? ""];
    if (type) files.set(name, { body: readFileSync(new URL(name, assets)), type });
  }

  // The page comes from our own build, never from a visitor: this reads it,
  // it does not filter HTML.
  const scriptHashes = [...page.matchAll(/<script>([\s\S]*?)<\/script[^>]*>/gi)].map(
    ([, code = ""]) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`,
  );

  return { page, files, scriptHashes };
}

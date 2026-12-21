// Serves the overview of the shared blocks for the end-to-end tests. The
// server of Turfer never shows that page, so this builds it apart, in a
// temporary folder, and serves it with the same headers as the real server:
// a block that the Content Security Policy refuses fails here too.
import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import { loadWebApp } from "../apps/server/src/web/assets.ts";
import { securityHeaders } from "../apps/server/src/web/security-headers.ts";
import { galleryPort } from "./gallery-address.ts";

const root = fileURLToPath(new URL("../apps/web/", import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "turfer-gallery-"));
await build({
  root,
  logLevel: "warn",
  build: { outDir: folder, emptyOutDir: true, rolldownOptions: { input: join(root, "gallery/index.html") } },
});
renameSync(join(folder, "gallery/index.html"), join(folder, "index.html"));

const gallery = loadWebApp(pathToFileURL(`${folder}/`));
const headers = securityHeaders(gallery.scriptHashes);

const server = createServer((request, response) => {
  const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
  const file = pathname.startsWith("/assets/") ? gallery.files.get(pathname.slice("/assets/".length)) : undefined;
  if (pathname === "/") {
    response.writeHead(200, { ...headers, "content-type": "text/html; charset=utf-8" }).end(gallery.page);
  } else if (file) {
    response.writeHead(200, { ...headers, "content-type": file.type }).end(file.body);
  } else {
    response.writeHead(404, headers).end();
  }
});
server.listen(galleryPort, "127.0.0.1");

function stop() {
  server.close();
  server.closeAllConnections();
  rmSync(folder, { recursive: true, force: true });
  process.exit(0);
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
